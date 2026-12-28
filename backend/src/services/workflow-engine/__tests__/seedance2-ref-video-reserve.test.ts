/**
 * Task A3 — Orchestrator reservation ffprobes Seedance 2 reference videos.
 *
 * Workflow (orchestrator) runs reserve credits in `node-executor.ts` via
 * `CreditsService.reserveCredits(userId, jobId, modelIdentifier, …)` — NOT via
 * the route's `creditGuard`. For a Seedance 2 node WITH connected reference
 * videos, KIE bills `unit × (input_video_duration + output_duration)`, but the
 * seeded `-ref` credit composite only encodes the per-8s OUTPUT rate (50cr for
 * 720p/8s). `commit_credits` can only refund — never up-charge — so the
 * orchestrator must reserve the FULL scaled BASE up front, exactly like the
 * route's `computeCredits` hook (A2).
 *
 * This test asserts the orchestrator passes a `creditOverride` of the SCALED
 * base (`ceil(6.25 × (6 + 8)) = 88`), not the plain `-ref` composite (50).
 *
 * Mirrors `node-executor-free-tier-gate.test.ts`: every external dep is stubbed
 * so the test runs in pure Node. `reserveCredits` throws a sentinel right after
 * being called so the flow short-circuits before `pollJobToCompletion` hangs;
 * we assert on the captured `creditOverride` option.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

// ---------------------------------------------------------------------------
// Hoisted mock state — declared before vi.mock() calls
// ---------------------------------------------------------------------------

const {
  mockCheckCredits,
  mockReserveCredits,
  mockProbeMediaDuration,
  mockGetAppSettings,
  mockSeedance2FromUrls,
  mockSeedance2FromDurations,
  mockH3FromUrls,
  mockH3FromDurations,
  mockH3RefImageCount,
  mockJobDelete,
  mockJobInsert,
  built,
} = vi.hoisted(() => ({
  mockCheckCredits: vi.fn(),
  mockReserveCredits: vi.fn(),
  mockProbeMediaDuration: vi.fn(),
  mockGetAppSettings: vi.fn(),
  mockSeedance2FromUrls: vi.fn(),
  mockSeedance2FromDurations: vi.fn(),
  mockH3FromUrls: vi.fn(),
  mockH3FromDurations: vi.fn(),
  mockH3RefImageCount: vi.fn(),
  mockJobDelete: vi.fn(),
  mockJobInsert: vi.fn(),
  // Mutable so a test can dispatch a different provider / reference set.
  built: {
    result: {} as Record<string, unknown>,
  },
}))

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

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
  // `mockJobDelete` records the deleted id so a test can assert the placeholder
  // jobs row is GONE when the duration gate rejects.
  const deleteFn = vi.fn().mockReturnValue({ eq: mockJobDelete.mockResolvedValue({ error: null }) })
  const singleFn = vi.fn().mockResolvedValue({ data: { id: "test-job-id" }, error: null })
  const selectFn = vi.fn().mockReturnValue({ single: singleFn })
  const insertFn = mockJobInsert.mockReturnValue({ select: selectFn })
  return {
    supabase: {
      from: vi.fn().mockReturnValue({
        insert: insertFn,
        update: updateFn,
        delete: deleteFn,
        select: vi.fn(),
      }),
    },
  }
})

vi.mock("@/ee/billing/credits.js", () => ({
  CreditsService: {
    checkCredits: mockCheckCredits,
    reserveCredits: mockReserveCredits,
  },
}))

vi.mock("@/lib/queue.js", () => ({ videoQueue: { add: vi.fn().mockResolvedValue(undefined) } }))
// A refusal by the model's selected route, armed for one case; otherwise the real admission (nothing routed here).
const routeRefusal = vi.hoisted(() => ({ armed: null as null | (() => Error) }))
vi.mock("@/ee/billing/video-route-admission.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/ee/billing/video-route-admission.js")>()
  return {
    ...actual,
    admitRoutedVideoAnywhere: vi.fn(async (args: Parameters<typeof actual.admitRoutedVideoAnywhere>[0]) => {
      if (routeRefusal.armed) throw routeRefusal.armed()
      return actual.admitRoutedVideoAnywhere(args)
    }),
  }
})
vi.mock("@/lib/render-queue.js", () => ({ renderQueue: { add: vi.fn().mockResolvedValue(undefined) } }))
vi.mock("@/workers/shared.js", () => ({ refundJobCredits: vi.fn().mockResolvedValue(undefined) }))

// Markup source — node-executor mirrors the route guard (base → ceil(base × (1+markup%))).
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: mockGetAppSettings }))

// The shared ee billing helper is loaded via DYNAMIC import in node-executor;
// mocking the module id intercepts that dynamic import too.
vi.mock("@/ee/billing/seedance2-ref-video-credits.js", () => ({
  seedance2RefVideoBaseCreditsFromUrls: mockSeedance2FromUrls,
  seedance2RefVideoBaseCreditsFromDurations: mockSeedance2FromDurations,
  // The stored-rows pass hands the pricer a row reader; this harness's pricer ignores it.
  pricedWithStoredRows: async <T,>(price: (rowBase: (id: string) => number | undefined) => T) => price(() => undefined),
}))

vi.mock("@/ee/billing/minimax-h3-credits.js", () => ({
  minimaxH3BaseCreditsFromUrls: mockH3FromUrls,
  minimaxH3BaseCreditsFromDurations: mockH3FromDurations,
  minimaxH3BillableRefImageCount: mockH3RefImageCount,
  MINIMAX_H3_FREE_INPUT_IMAGES: 5,
}))

// ffmpeg probe (also referenced by the shared helper; mocked for safety).
vi.mock("@/providers/video/ffmpeg-utils.js", () => ({
  probeMediaDuration: mockProbeMediaDuration,
  // A model that names its reference containers (HappyWan) reads the clip's format too: an mp4.
  probeMediaFormatAndDuration: vi.fn(async () => ({ formatNames: ["mov", "mp4", "m4a", "3gp", "3g2", "mj2"], durationSec: 6 })),
}))

// payload-builder stub: a Seedance 2 i2v node with a connected reference video.
// The orchestrator reads provider/resolution/duration/referenceVideoUrls from
// the built payload to compute the override.
vi.mock("../payload-builder.js", () => ({
  buildPayload: vi.fn(() => built.result),
  buildNodeRefMap: vi.fn().mockReturnValue({}),
}))

vi.mock("../output-extractor.js", () => ({ buildNodeOutputFromJobData: vi.fn() }))
vi.mock("../resolve-field-mappings.js", () => ({
  resolveFieldMappings: vi.fn().mockReturnValue({ node: { id: "n1", type: "image-to-video", data: {} }, appliedMappings: [] }),
  NODE_MAPPABLE_FIELDS: {},
}))
vi.mock("../execution-graph.js", () => ({
  isSourceNode: vi.fn().mockReturnValue(false),
  isSkipNode: vi.fn().mockReturnValue(false),
}))
vi.mock("../inline-executor.js", () => ({}))
vi.mock("../sub-workflow-handler.js", () => ({}))
vi.mock("../reference-sheet-stage-a.js", () => ({ ensureWorkflowSheetPanels: vi.fn() }))
// @nodaro/prompts was mocked whole here; split per entry, the entries without an override stay mocked empty (tools/package-entries/codemod.mjs).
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
// Partial mock: the engine-shaped helpers stay stubbed, but everything the
// reference-video duration gate reads (VIDEO_REF_VIDEO_DURATION_LIMITS,
// checkRefVideoDurations, VIDEO_REF_LIMITS_BY_PROVIDER, isMinimaxH3Provider)
// comes from the REAL package — the whole point is to exercise the shipped
// bounds, not a re-typed copy of them.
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

// ---------------------------------------------------------------------------
// Import SUT after mocks
// ---------------------------------------------------------------------------

import { executeNode } from "../node-executor.js"
import type { SimpleNode, OrchestratorContext } from "../types.js"

function makeNode(): SimpleNode {
  return {
    id: "n1",
    type: "image-to-video",
    data: { provider: "seedance-2", resolution: "720p", duration: 8 },
  }
}

/** The payload `buildPayload` hands back for this dispatch. */
function setBuiltPayload(payload: Record<string, unknown>, modelIdentifier: string): void {
  built.result = {
    jobName: "image-to-video",
    queueName: "video-generation",
    modelIdentifier,
    payload: { jobId: "test-job-id", ...payload },
  }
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

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

/** Common mock state for every dispatch in this file. */
function resetHarness(): void {
  vi.clearAllMocks()
  // 0% markup → post-markup override == base, so we assert the pure base.
  mockGetAppSettings.mockResolvedValue({ cost_markup_percent: 0 })
  // 6s reference video; output 8s, 720p → ceil(6.25 × 14) = 88.
  mockProbeMediaDuration.mockResolvedValue(6)
  mockSeedance2FromUrls.mockResolvedValue(88)
  mockSeedance2FromDurations.mockReturnValue(88)
  mockH3FromUrls.mockResolvedValue(1187)
  mockH3FromDurations.mockReturnValue(1187)
  mockH3RefImageCount.mockReturnValue(0)
  mockCheckCredits.mockResolvedValue({ allowed: true, balance: 5000, watermark: false })
  // Short-circuit before pollJobToCompletion hangs.
  mockReserveCredits.mockRejectedValue(new Error("reservation-sentinel"))
}

describe("node-executor — Seedance 2 ref-video reservation (Task A3)", () => {
  beforeEach(() => {
    resetHarness()
    setBuiltPayload(
      {
        provider: "seedance-2",
        resolution: "720p",
        duration: 8,
        imageUrl: "https://in.png",
        referenceVideoUrls: ["https://ref.mp4"],
      },
      "seedance-2:8s:720p-ref",
    )
  })

  it("reserves the scaled base (88), not the plain -ref composite (50)", async () => {
    await expect(executeNode(makeNode(), {}, [], [], {}, makeCtx())).rejects.toThrow(/reservation-sentinel|Credit reservation failed/)

    // The executor probed the clip ONCE (seedance-2 has no declared bound, so
    // the gate did not) and the shared helper was consulted with the resolved
    // output spec + that probe — never through its own private probe.
    expect(mockProbeMediaDuration).toHaveBeenCalledTimes(1)
    expect(mockSeedance2FromUrls).not.toHaveBeenCalled()
    expect(mockSeedance2FromDurations).toHaveBeenCalledTimes(1)
    expect(mockSeedance2FromDurations).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "seedance-2",
        resolution: "720p",
        outputDurationSec: 8,
        durationsSec: [6],
      }),
    )

    // reserveCredits got the scaled BASE override (88), keyed by the -ref id.
    expect(mockReserveCredits).toHaveBeenCalledTimes(1)
    const [userId, jobId, modelIdentifier, , , options] = mockReserveCredits.mock.calls[0] as [
      string, string, string, number, number, { creditOverride?: number } | undefined,
    ]
    expect(userId).toBe("user-1")
    expect(jobId).toBe("test-job-id")
    expect(modelIdentifier).toBe("seedance-2:8s:720p-ref")
    expect(options?.creditOverride).toBe(88)
  })
})

// ---------------------------------------------------------------------------
// Task 14 (B) — the DAG duration gate
//
// The routes reject an out-of-bounds reference clip in a preHandler, but a
// workflow / published-app run never touches a route: `executeWorkerNode`
// reserved credits and dispatched, and the run only learned about the 52.8s
// clip from KIE's reject ("video duration 52838 ms, expected [2000, 15000] ms")
// — after paying, and taking every sibling node down with it.
//
// Pinned here: the gate throws BEFORE the reservation, leaves NO jobs row, and
// carries the user-facing sentence as the error message (which the orchestrator
// stores verbatim in `nodeStates[nodeId].error`) plus the stable
// `video_too_long` code.
// ---------------------------------------------------------------------------

describe("node-executor — reference-video duration gate (Task 14)", () => {
  beforeEach(() => {
    resetHarness()
  })

  it("minimax-h3: a 52.8s clip throws before the reservation and leaves no jobs row", async () => {
    mockProbeMediaDuration.mockResolvedValue(52.838)
    setBuiltPayload(
      { provider: "minimax-h3", duration: 8, referenceVideoUrls: ["https://ref.mp4"] },
      "minimax-h3:8s",
    )

    await expect(executeNode(makeNode(), {}, [], [], {}, makeCtx())).rejects.toThrow(
      /Each reference video must be between 2 and 15 seconds — one is 52\.84s/,
    )

    // Nothing was reserved, and nothing was even checked for affordability.
    expect(mockCheckCredits).not.toHaveBeenCalled()
    expect(mockReserveCredits).not.toHaveBeenCalled()
    expect(mockH3FromUrls).not.toHaveBeenCalled()
    expect(mockH3FromDurations).not.toHaveBeenCalled()
    // The placeholder row created for the payload build is deleted again.
    expect(mockJobInsert).toHaveBeenCalledTimes(1)
    expect(mockJobDelete).toHaveBeenCalledWith("id", "test-job-id")
  })

  it("carries the stable `video_too_long` code the node state branches on", async () => {
    mockProbeMediaDuration.mockResolvedValue(52.838)
    setBuiltPayload(
      { provider: "minimax-h3", duration: 8, referenceVideoUrls: ["https://ref.mp4"] },
      "minimax-h3:8s",
    )

    const err = await executeNode(makeNode(), {}, [], [], {}, makeCtx()).catch((e: unknown) => e)
    expect((err as { errorCode?: string }).errorCode).toBe("video_too_long")
    // The message is a finished sentence — the orchestrator surfaces it as-is.
    expect((err as Error).message).toContain("Trim it (a Trim Video node upstream works)")
  })

  it("minimax-h3: three legal clips over the 15s COMBINED cap are rejected too", async () => {
    mockProbeMediaDuration.mockResolvedValue(6)
    setBuiltPayload(
      {
        provider: "minimax-h3",
        duration: 8,
        referenceVideoUrls: ["https://a.mp4", "https://b.mp4", "https://c.mp4"],
      },
      "minimax-h3:8s",
    )

    await expect(executeNode(makeNode(), {}, [], [], {}, makeCtx())).rejects.toThrow(
      /must not exceed 15 seconds in total — these add up to 18\.00s/,
    )
    expect(mockReserveCredits).not.toHaveBeenCalled()
  })

  it("minimax-h3: a legal clip reserves from the gate's probe — ONE ffprobe per clip (R15)", async () => {
    mockProbeMediaDuration.mockResolvedValue(5)
    setBuiltPayload(
      { provider: "minimax-h3", duration: 8, referenceVideoUrls: ["https://ref.mp4"] },
      "minimax-h3:8s",
    )

    await expect(executeNode(makeNode(), {}, [], [], {}, makeCtx())).rejects.toThrow(
      /reservation-sentinel|Credit reservation failed/,
    )

    // The gate probed once; the pricer read THAT array instead of re-probing.
    expect(mockProbeMediaDuration).toHaveBeenCalledTimes(1)
    expect(mockH3FromUrls).not.toHaveBeenCalled()
    expect(mockH3FromDurations).toHaveBeenCalledWith(
      expect.objectContaining({ outputDurationSec: 8, durationsSec: [5] }),
    )
    expect(mockReserveCredits).toHaveBeenCalledWith(
      "user-1", "test-job-id", "minimax-h3:8s", 0, 0,
      expect.objectContaining({ creditOverride: 1187 }),
    )
  })

  it("seedance-2-5: the same gate rejects a 52.8s clip on the seedance lane", async () => {
    mockProbeMediaDuration.mockResolvedValue(52.838)
    setBuiltPayload(
      {
        provider: "seedance-2-5",
        resolution: "720p",
        duration: 8,
        referenceVideoUrls: ["https://ref.mp4"],
      },
      "seedance-2-5:8s:720p-ref",
    )

    await expect(executeNode(makeNode(), {}, [], [], {}, makeCtx())).rejects.toThrow(
      /between 2 and 30 seconds/,
    )
    expect(mockReserveCredits).not.toHaveBeenCalled()
    expect(mockSeedance2FromUrls).not.toHaveBeenCalled()
    expect(mockSeedance2FromDurations).not.toHaveBeenCalled()
    expect(mockJobDelete).toHaveBeenCalledWith("id", "test-job-id")
  })

  it("seedance-2-5: a legal clip prices from the gate's probe (R15)", async () => {
    mockProbeMediaDuration.mockResolvedValue(6)
    setBuiltPayload(
      {
        provider: "seedance-2-5",
        resolution: "720p",
        duration: 8,
        referenceVideoUrls: ["https://ref.mp4"],
      },
      "seedance-2-5:8s:720p-ref",
    )

    await expect(executeNode(makeNode(), {}, [], [], {}, makeCtx())).rejects.toThrow(
      /reservation-sentinel|Credit reservation failed/,
    )
    expect(mockProbeMediaDuration).toHaveBeenCalledTimes(1)
    expect(mockSeedance2FromUrls).not.toHaveBeenCalled()
    expect(mockSeedance2FromDurations).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "seedance-2-5", durationsSec: [6] }),
    )
  })

  it("a FAILED probe neither blocks the run nor lowers the reservation", async () => {
    mockProbeMediaDuration.mockRejectedValue(new Error("ffprobe exited 1"))
    setBuiltPayload(
      { provider: "minimax-h3", duration: 8, referenceVideoUrls: ["https://ref.mp4"] },
      "minimax-h3:8s",
    )

    await expect(executeNode(makeNode(), {}, [], [], {}, makeCtx())).rejects.toThrow(
      /reservation-sentinel|Credit reservation failed/,
    )
    // NaN reaches the pricer verbatim, where it still costs the 15s worst case.
    const args = mockH3FromDurations.mock.calls[0]?.[0] as { durationsSec: number[] }
    expect(args.durationsSec).toHaveLength(1)
    expect(Number.isNaN(args.durationsSec[0])).toBe(true)
    expect(mockReserveCredits).toHaveBeenCalled()
  })

  it("a node with no duration reserves the provider's own 8s render, not a literal 5 (seedance-2-5, #1397)", async () => {
    setBuiltPayload(
      {
        provider: "seedance-2-5",
        resolution: "720p",
        referenceVideoUrls: ["https://ref.mp4"],
      },
      "seedance-2-5:8s:720p-ref",
    )
    await expect(executeNode(makeNode(), {}, [], [], {}, makeCtx())).rejects.toThrow(
      /reservation-sentinel|Credit reservation failed/,
    )
    expect(mockSeedance2FromDurations).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "seedance-2-5", outputDurationSec: 8, durationsSec: [6] }),
    )
  })

  it("an Auto (edit-shape) node hands its requested -1 to the hold rule, so the hold follows the source clip", async () => {
    setBuiltPayload(
      {
        provider: "seedance-2-5",
        resolution: "720p",
        duration: -1,
        referenceVideoUrls: ["https://ref.mp4"],
      },
      "seedance-2-5:30s:720p-ref",
    )
    await expect(executeNode(makeNode(), {}, [], [], {}, makeCtx())).rejects.toThrow(
      /reservation-sentinel|Credit reservation failed/,
    )
    expect(mockSeedance2FromDurations).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "seedance-2-5", outputDurationSec: 30, requestedDuration: -1, durationsSec: [6] }),
    )
  })

  it("a provider with no declared bound is never CHECKED by the gate, but the reservation probes it once and carries the probe on the job", async () => {
    // seedance-2 has no VIDEO_REF_VIDEO_DURATION_LIMITS row: the gate returns
    // immediately (no bound to enforce). The reservation is still scaled by
    // input seconds, and the settlement prices the input from the SAME probe,
    // so the executor probes once and writes it onto the row.
    setBuiltPayload(
      {
        provider: "seedance-2",
        resolution: "720p",
        duration: 8,
        referenceVideoUrls: ["https://ref.mp4"],
      },
      "seedance-2:8s:720p-ref",
    )

    await expect(executeNode(makeNode(), {}, [], [], {}, makeCtx())).rejects.toThrow(
      /reservation-sentinel|Credit reservation failed/,
    )
    expect(mockProbeMediaDuration).toHaveBeenCalledTimes(1)
    expect(mockProbeMediaDuration).toHaveBeenCalledWith("https://ref.mp4")
    expect(mockSeedance2FromUrls).not.toHaveBeenCalled()
    expect(mockSeedance2FromDurations).toHaveBeenCalledWith(expect.objectContaining({ durationsSec: [6] }))
    // The row's input_data carries the probe for the settlement (the worker's
    // queue payload carries it too, past the reservation this harness stops at).
    const { supabase } = await import("@/lib/supabase.js")
    const updateFn = vi.mocked(supabase.from)("jobs").update
    expect(updateFn).toHaveBeenCalledWith(
      expect.objectContaining({ input_data: expect.objectContaining({ refVideoDurationsSec: [6] }) }),
    )
  })
})

describe("node-executor — Wan 3.0 with reference videos (decided 2026-12-08)", () => {
  beforeEach(() => {
    resetHarness()
  })

  it("clips + output over the provider's 30 s throws before the reservation, with the routes' sentence and code, and leaves no jobs row", async () => {
    mockProbeMediaDuration.mockResolvedValue(10)
    setBuiltPayload({ provider: "wan-3", resolution: "720p", duration: 25, referenceVideoUrls: ["https://ref.mp4"] }, "wan-3:25s:720p")
    const err = (await executeNode(makeNode(), {}, [], [], {}, makeCtx()).catch((e: unknown) => e)) as Error & { errorCode?: string }
    expect(err.message).toMatch(/at most 30 seconds of reference video and output together/)
    expect(err.errorCode).toBe("video_too_long")
    expect(mockCheckCredits).not.toHaveBeenCalled()
    expect(mockReserveCredits).not.toHaveBeenCalled()
    expect(mockSeedance2FromDurations).not.toHaveBeenCalled()
    expect(mockJobDelete).toHaveBeenCalledWith("id", "test-job-id")
  })

  it("a clip over 15 s is refused too", async () => {
    mockProbeMediaDuration.mockResolvedValue(15.03)
    setBuiltPayload({ provider: "wan-3", resolution: "720p", duration: 5, referenceVideoUrls: ["https://ref.mp4"] }, "wan-3:5s:720p")
    await expect(executeNode(makeNode(), {}, [], [], {}, makeCtx())).rejects.toThrow(/between 1 and 15 seconds — one is 15\.03s/)
    expect(mockReserveCredits).not.toHaveBeenCalled()
  })

  it("a legal clip holds the reference-seconds price, from the gate's one probe of the clip", async () => {
    mockProbeMediaDuration.mockResolvedValue(5)
    mockSeedance2FromDurations.mockReturnValue(600)
    setBuiltPayload({ provider: "wan-3", resolution: "720p", duration: 10, referenceVideoUrls: ["https://ref.mp4"] }, "wan-3:10s:720p")
    await expect(executeNode(makeNode(), {}, [], [], {}, makeCtx())).rejects.toThrow(/reservation-sentinel|Credit reservation failed/)
    expect(mockProbeMediaDuration).toHaveBeenCalledTimes(1)
    expect(mockSeedance2FromDurations).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "wan-3", resolution: "720p", outputDurationSec: 10, requestedDuration: 10, durationsSec: [5] }),
    )
    expect(mockReserveCredits).toHaveBeenCalledWith(
      "user-1", "test-job-id", "wan-3:10s:720p", 0, 0,
      expect.objectContaining({ creditOverride: 600 }),
    )
  })

  it("no reference video: no probe and no reference-seconds hold, as before", async () => {
    setBuiltPayload({ provider: "wan-3", resolution: "720p", duration: 10 }, "wan-3:10s:720p")
    await expect(executeNode(makeNode(), {}, [], [], {}, makeCtx())).rejects.toThrow(/reservation-sentinel|Credit reservation failed/)
    expect(mockProbeMediaDuration).not.toHaveBeenCalled()
    expect(mockSeedance2FromDurations).not.toHaveBeenCalled()
    expect(mockSeedance2FromUrls).not.toHaveBeenCalled()
  })
})

describe("node-executor — a request the model's selected route cannot take", () => {
  beforeEach(() => {
    resetHarness()
    setBuiltPayload(
      { provider: "seedance-2", resolution: "720p", duration: 8, imageUrl: "https://in.png", referenceVideoUrls: ["https://ref.mp4"] },
      "seedance-2:8s:720p-ref",
    )
  })
  afterEach(() => { routeRefusal.armed = null })

  it("fails the node with the refusal's own sentence and code, holds nothing and leaves no jobs row", async () => {
    const { RouteCannotTakeRequestError, ROUTE_REFUSAL_MESSAGES } = await import("@/lib/video-route-refusal.js")
    routeRefusal.armed = () => new RouteCannotTakeRequestError("seedance-2:8s:720p-ref", "reference_unreadable", "not-accepted:some-route-code")
    const err = (await executeNode(makeNode(), {}, [], [], {}, makeCtx()).catch((e: unknown) => e)) as Error & { errorCode?: string }
    // Never "Credit reservation failed" or the operator's price sentence: the node says why.
    expect(err.message).toBe(ROUTE_REFUSAL_MESSAGES.reference_unreadable)
    expect(err.errorCode).toBe("route_cannot_take_request")
    expect(mockCheckCredits).not.toHaveBeenCalled()
    expect(mockReserveCredits).not.toHaveBeenCalled()
    expect(mockJobDelete).toHaveBeenCalledWith("id", "test-job-id")
  })
})

// ---------------------------------------------------------------------------
// A HappyWan edit takes the one clip it edits (decided 2026-12-09): the DAG
// twin of the routes' refusal, before any clip is probed or anything is held.
// ---------------------------------------------------------------------------

describe("node-executor — a HappyWan edit takes one source clip", () => {
  beforeEach(() => {
    resetHarness()
  })

  it("two clips with an edit declared: refused with the routes' sentence and code, nothing probed or held, no jobs row", async () => {
    setBuiltPayload(
      { provider: "happywan-prime", resolution: "720p", duration: -1, referenceTaskType: "edit", referenceVideoUrls: ["https://a.mp4", "https://b.mp4"] },
      "happywan-prime:45s:720p",
    )
    const err = (await executeNode(makeNode(), {}, [], [], {}, makeCtx()).catch((e: unknown) => e)) as Error & { errorCode?: string }
    expect(err.message).toBe("happywan-prime takes at most 1 reference video for an edit (the clip it edits); this request sends 2. Remove 1.")
    expect(err.errorCode).toBe("too_many_references")
    expect(mockProbeMediaDuration).not.toHaveBeenCalled()
    expect(mockCheckCredits).not.toHaveBeenCalled()
    expect(mockReserveCredits).not.toHaveBeenCalled()
    expect(mockJobDelete).toHaveBeenCalledWith("id", "test-job-id")
  })

  it("one clip goes on to the reservation; two clips with no edit declared too", async () => {
    for (const payload of [
      { referenceTaskType: "edit", referenceVideoUrls: ["https://a.mp4"] },
      { referenceVideoUrls: ["https://a.mp4", "https://b.mp4"] },
    ]) {
      resetHarness()
      setBuiltPayload({ provider: "happywan", resolution: "720p", duration: -1, ...payload }, "happywan:45s:720p")
      await expect(executeNode(makeNode(), {}, [], [], {}, makeCtx())).rejects.toThrow(/reservation-sentinel|Credit reservation failed/)
      expect(mockReserveCredits).toHaveBeenCalledTimes(1)
    }
  })
})

// ---------------------------------------------------------------------------
// A Gemini Omni edit renders the stretch of its clip that it edits: the DAG
// twin of the routes' two rules. The free-credit limit is asked about those
// seconds, never the length on the node, and a trim that starts where the clip
// has ended is refused before anything is held.
// ---------------------------------------------------------------------------

describe("node-executor — a Gemini Omni edit is judged on the stretch of its clip that it edits", () => {
  beforeEach(() => {
    resetHarness()
  })
  const edit = (provider: string, payload: Record<string, unknown> = {}) =>
    setBuiltPayload({ provider, resolution: "720p", duration: 4, referenceVideoUrls: ["https://ref.mp4"], ...payload }, `${provider}:vref`)
  const judgedSec = () => (mockCheckCredits.mock.calls[0]?.[4] as { video?: { duration?: unknown } } | undefined)?.video?.duration

  it.each(["gemini-omni-video", "gemini-omni-flash", "gemini-omni-flash-1-2"])("%s: the credit check is asked about the clip's own seconds, after the trim, and the clip is read once", async (provider) => {
    for (const [clipSec, trim, sec] of [
      [9.6, {}, 10],
      [3.4, {}, 4],
      [30, { videoTrimStart: 12, videoTrimEnd: 15 }, 3],
    ] as const) {
      resetHarness()
      mockProbeMediaDuration.mockResolvedValue(clipSec)
      edit(provider, trim)
      await expect(executeNode(makeNode(), {}, [], [], {}, makeCtx())).rejects.toThrow(/reservation-sentinel|Credit reservation failed/)
      expect(judgedSec(), `${clipSec} s, ${JSON.stringify(trim)}`).toBe(sec)
      expect(mockProbeMediaDuration).toHaveBeenCalledTimes(1)
    }
  })

  it("a run with no source clip is judged on the length on the node", async () => {
    setBuiltPayload({ provider: "gemini-omni-video", resolution: "720p", duration: 6, imageUrl: "https://in.png" }, "gemini-omni-video:6")
    await expect(executeNode(makeNode(), {}, [], [], {}, makeCtx())).rejects.toThrow(/reservation-sentinel|Credit reservation failed/)
    expect(judgedSec()).toBe(6)
    expect(mockProbeMediaDuration).not.toHaveBeenCalled()
  })

  it.each(["gemini-omni-video", "gemini-omni-flash", "gemini-omni-flash-1-2"])("%s: a trim that starts past the clip's end throws the routes' sentence and code, holds nothing and leaves no jobs row", async (provider) => {
    mockProbeMediaDuration.mockResolvedValue(2)
    edit(provider, { videoTrimStart: 3 })
    const err = (await executeNode(makeNode(), {}, [], [], {}, makeCtx()).catch((e: unknown) => e)) as Error & { errorCode?: string }
    expect(err.message).toMatch(/trim starts at 3 s/)
    expect(err.errorCode).toBe("validation_error")
    expect(mockCheckCredits).not.toHaveBeenCalled()
    expect(mockReserveCredits).not.toHaveBeenCalled()
    expect(mockJobDelete).toHaveBeenCalledWith("id", "test-job-id")
  })
})

// ---------------------------------------------------------------------------
// Gemini Omni takes one source clip, and 7 input places between its pictures
// and that clip, which takes 2: the DAG twin of the routes' refusal. Its worker
// refuses such a run every time, after it was held.
// ---------------------------------------------------------------------------

describe("node-executor — more inputs than a Gemini Omni run takes", () => {
  const pictures = (n: number) => Array.from({ length: n }, (_, i) => `https://p${i + 1}.png`)
  const TWO_CLIPS = ["https://a.mp4", "https://b.mp4"]

  beforeEach(() => {
    resetHarness()
  })

  it.each([
    ["two source clips", { provider: "gemini-omni-video", referenceVideoUrls: TWO_CLIPS }, "gemini-omni-video takes at most 1 reference video (the clip it edits); this request sends 2. Remove 1."],
    ["two source clips on Flash 1.2", { provider: "gemini-omni-flash-1-2", referenceVideoUrls: TWO_CLIPS }, "gemini-omni-flash-1-2 takes at most 1 reference video (the clip it edits); this request sends 2. Remove 1."],
    ["9 pictures", { provider: "gemini-omni-flash", referenceImageUrls: pictures(9) }, "gemini-omni-flash takes at most 7 reference images; this request sends 9. Remove 2."],
  ])("%s: refused with the routes' sentence and code, nothing probed or held, no jobs row", async (_name, payload, sentence) => {
    setBuiltPayload({ resolution: "720p", duration: 4, ...payload }, "gemini-omni-video:4")
    const err = (await executeNode(makeNode(), {}, [], [], {}, makeCtx()).catch((e: unknown) => e)) as Error & { errorCode?: string }
    expect(err.message).toBe(sentence)
    expect(err.errorCode).toBe("too_many_references")
    expect(mockProbeMediaDuration).not.toHaveBeenCalled()
    expect(mockCheckCredits).not.toHaveBeenCalled()
    expect(mockReserveCredits).not.toHaveBeenCalled()
    expect(mockJobDelete).toHaveBeenCalledWith("id", "test-job-id")
  })

  it("a start frame's pictures are cut to fit beside it, so its run goes on to the reservation", async () => {
    setBuiltPayload({ provider: "gemini-omni-video", resolution: "720p", duration: 4, imageUrl: "https://in.png", referenceImageUrls: pictures(9) }, "gemini-omni-video:4")
    await expect(executeNode(makeNode(), {}, [], [], {}, makeCtx())).rejects.toThrow(/reservation-sentinel|Credit reservation failed/)
    expect(mockReserveCredits).toHaveBeenCalledTimes(1)
  })
})
