/**
 * The workflow orchestrator's reservation lane with a model served only by a
 * route (lib/route-only-gate.ts): before anything is held, the node's run is
 * judged by the gate, with its reserve price id, its job type, its payload and
 * whether its hold is one no route admission sees (a metered hold, a step a
 * pack covers). A refusal fails the node with its sentence and code, before
 * any credit check or hold, its job removed and nothing queued; no refusal
 * leaves the reservation as it was.
 *
 * Scaffold as `node-executor-video-platform-route.test.ts`.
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
const gate = vi.hoisted(() => ({ routeOnlyHoldRefusal: vi.fn() }))
vi.mock("@/lib/route-only-gate.js", () => gate)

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
import { RouteCannotTakeRequestError, ROUTE_REFUSAL_MESSAGES, settingNotOfferedRefusal } from "../../../lib/video-route-refusal.js"
import type { SimpleNode, OrchestratorContext } from "../types.js"

const PRICE = "route-only-x:5s:720p"
const node = (): SimpleNode => ({ id: "n1", type: "image-to-video", data: { provider: "route-only-x", duration: 5, resolution: "720p" } })
const ctx = (over: Record<string, unknown> = {}): OrchestratorContext => ({
  executionId: "exec-1", workflowId: "wf-1", userId: "user-1", triggerType: "manual", cancelled: false, isAppRun: false, onJobCreated: vi.fn(), ...over,
}) as unknown as OrchestratorContext

beforeEach(() => {
  vi.clearAllMocks()
  built.result = {
    jobName: "image-to-video",
    queueName: "video-generation",
    modelIdentifier: PRICE,
    payload: { jobId: "test-job-id", provider: "route-only-x", prompt: "a cat", duration: 5, resolution: "720p", cfgScale: 0.5 },
  }
  mockGetAppSettings.mockResolvedValue({ cost_markup_percent: 0 })
  mockCheckCredits.mockResolvedValue({ allowed: true, balance: 5000, watermark: false })
  mockReserveCredits.mockResolvedValue({ usageLogId: "log-1", creditsReserved: 110, watermark: false })
  mockQueueAdd.mockRejectedValue(new Error("queue-sentinel"))
  platform.admitPlatformRouteAnywhere.mockResolvedValue(null)
  gate.routeOnlyHoldRefusal.mockReturnValue(null)
})

describe("node-executor — a model served only by a route, before its hold", () => {
  it("asks the gate with the reserve price id, the job type and the payload; no refusal holds as always", async () => {
    await expect(executeNode(node(), {}, [], [], {}, ctx())).rejects.toThrow(/queue-sentinel/)
    expect(gate.routeOnlyHoldRefusal).toHaveBeenCalledWith({ priceId: PRICE, jobType: "image-to-video", input: expect.objectContaining({ provider: "route-only-x", cfgScale: 0.5 }) })
    expect(mockReserveCredits).toHaveBeenCalledTimes(1)
  })

  it("a step it is not run on fails the node with the sentence and code, before any check or hold; its job is removed", async () => {
    gate.routeOnlyHoldRefusal.mockReturnValue(new RouteCannotTakeRequestError(PRICE, "step_not_offered", "route-only:job-type:lip-sync"))
    const err = await executeNode(node(), {}, [], [], {}, ctx()).then(() => null, (e: unknown) => e as Error & { errorCode?: string })
    expect(err?.message).toBe(ROUTE_REFUSAL_MESSAGES.step_not_offered)
    expect(err?.errorCode).toBe("route_cannot_take_request")
    expect(mockCheckCredits).not.toHaveBeenCalled()
    expect(mockReserveCredits).not.toHaveBeenCalled()
    expect(mockQueueAdd).not.toHaveBeenCalled()
    expect(mockJobDelete).toHaveBeenCalled()
  })

  it("a setting it offers that the request cannot carry is named in the node's failure", async () => {
    gate.routeOnlyHoldRefusal.mockReturnValue(settingNotOfferedRefusal(PRICE, "Web search"))
    const err = await executeNode(node(), {}, [], [], {}, ctx()).then(() => null, (e: unknown) => e as Error)
    expect(err?.message).toContain('"Web search"')
    expect(mockReserveCredits).not.toHaveBeenCalled()
  })

  it("a step a pack covers is asked as a hold no route admission sees", async () => {
    await executeNode(node(), {}, [], [], {}, ctx({ coveredBy: { packId: "p" } })).catch(() => {})
    expect(gate.routeOnlyHoldRefusal).toHaveBeenCalledWith(expect.objectContaining({ unseen: "covered" }))
  })
})
