import { describe, it, expect, vi, beforeEach } from "vitest"
import { renderHook, act } from "@testing-library/react"
import { makePlan, REV_A, REV_B } from "@/lib/scene3d/__tests__/fixture"

// ---------------------------------------------------------------------------
// Mock variables (hoisted above vi.mock calls)
// ---------------------------------------------------------------------------

const mockGetBatchJobStatus = vi.fn()
const mockListWorkflowExecutions = vi.fn()
const mockGetCharacter = vi.fn()
const mockSupabaseFrom = vi.fn()
const mockLoadWorkflow = vi.fn()
const mockSetWorkflowId = vi.fn()
const mockMarkClean = vi.fn()
const mockSetSaveStatus = vi.fn()
const mockSetLoadedUpdatedAt = vi.fn()
const mockSetLoadedVersion = vi.fn()
const mockSetRemoteUpdatedAt = vi.fn()
const mockGetWorkflowDocument = vi.fn()

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}))

vi.mock("@/ee/hooks/queries/use-credits-queries", () => ({
  prefetchModelCredits: vi.fn().mockResolvedValue(undefined),
}))

vi.mock("@/lib/api", () => ({
  getBatchJobStatus: (...args: unknown[]) => mockGetBatchJobStatus(...args),
  listWorkflowExecutions: (...args: unknown[]) => mockListWorkflowExecutions(...args),
  getCharacter: (...args: unknown[]) => mockGetCharacter(...args),
  // The load path asks the server what this caller may do, so viewer mode is
  // decided before somebody types into a canvas they cannot save. It is
  // fire-and-forget by design: rejecting here must leave the canvas exactly as
  // these tests already expect to find it, which is what this stub asserts by
  // being the failing case.
  getWorkflowAccess: () => Promise.reject(new Error("not mocked in this file")),
  // How the check tells a 404 (no access at all, an answer) from a failure.
  isNotFoundError: (err: unknown) => err instanceof Error && (err as { code?: unknown }).code === "not_found",
  // The load reads the workflow through lib/workflow-content.ts: the stored
  // row only for its owner (the signed-in "u1"), the server's answer for
  // anyone else.
  getCurrentUserId: async () => "u1",
  getWorkflowDocument: (...args: unknown[]) => mockGetWorkflowDocument(...args),
}))

vi.mock("@/lib/supabase", () => ({
  createClient: () => ({
    from: (...args: unknown[]) => mockSupabaseFrom(...args),
    auth: {
      getUser: async () => ({ data: { user: { id: "u1" } } }),
    },
  }),
}))

vi.mock("@/hooks/use-workflow-store", () => {
  const storeState = {
    workflowId: "w1",
    workflowName: "Test",
    nodes: [],
    edges: [],
    characterDefinitions: [],
    flowPromptTemplates: {},
    saveStatus: "idle",
    loadedUpdatedAt: null as string | null,
    remoteUpdatedAt: null as string | null,
  }
  return {
    useWorkflowStore: Object.assign(
      (selector: (s: Record<string, unknown>) => unknown) =>
        selector({
          ...storeState,
          loadWorkflow: mockLoadWorkflow,
          setWorkflowId: mockSetWorkflowId,
          markClean: mockMarkClean,
          setSaveStatus: mockSetSaveStatus,
          setLoadedUpdatedAt: mockSetLoadedUpdatedAt,
          setLoadedVersion: mockSetLoadedVersion,
          setRemoteUpdatedAt: mockSetRemoteUpdatedAt,
          setIsWorkflowLoading: vi.fn(),
          applySaveSuccess: vi.fn(),
        }),
      {
        getState: () => ({
          ...storeState,
          loadWorkflow: mockLoadWorkflow,
          setWorkflowId: mockSetWorkflowId,
          markClean: mockMarkClean,
          setSaveStatus: mockSetSaveStatus,
          setLoadedUpdatedAt: mockSetLoadedUpdatedAt,
          setLoadedVersion: mockSetLoadedVersion,
          setRemoteUpdatedAt: mockSetRemoteUpdatedAt,
          setIsWorkflowLoading: vi.fn(),
          applySaveSuccess: vi.fn(),
        }),
        setState: vi.fn(),
        subscribe: vi.fn(),
        destroy: vi.fn(),
      },
    ),
  }
})

// ---------------------------------------------------------------------------
// Import under test (after mocks)
// ---------------------------------------------------------------------------

import { videoOverlayResultFresh } from "@/lib/video-overlay-composition"
import { stripStudioDraftWorkflow } from "@nodaro/shared/pipeline"
import { editPlanBasis, EDITED_EDL_VERSION } from "@nodaro/shared/edl"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { useWorkflowPersistence, TERMINAL_RESTORABLE_STATUSES, executionSettledAt, applyCompletedExecutionResults, applyBackendExecutionState } from "../use-workflow-persistence"
import { deriveInstagramScrapeCardState } from "@/components/nodes/instagram-scrape-run-state"
import { nodeOf } from "@/lib/workflow-node"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const VALID_UUID = "a1b2c3d4-e5f6-7890-abcd-ef1234567890"
const VALID_UUID_2 = "b2c3d4e5-f6a7-8901-bcde-f12345678901"
/** When a node the run EXECUTED started. A completed state with no start only
 *  passed the node's saved data through, and writes nothing (lib/seeded-node-state.ts). */
const RAN_AT = "2026-10-04T10:00:00.000Z"

function makeNode(overrides: Record<string, unknown> = {}) {
  return {
    id: "n1",
    type: "generate-image",
    position: { x: 0, y: 0 },
    data: { label: "Test", executionStatus: "idle" },
    ...overrides,
  }
}

/**
 * A PostgREST read of one stored row that honours `.eq` filters the way the
 * table does, so a read that drops the owner filter hands back the row — and
 * the tests below see it. `returned` records every row a read actually handed
 * back to the browser.
 */
const returned: unknown[] = []
function rowQuery(row: Record<string, unknown> | null, error: { message: string } | null = null) {
  const filters: Array<[string, unknown]> = []
  const match = () => (row && filters.every(([col, val]) => row[col] === val) ? row : null)
  const answer = () => {
    const data = error ? null : match()
    if (data) returned.push(data)
    return { data, error }
  }
  const query = {
    eq: (col: string, val: unknown) => {
      filters.push([col, val])
      return query
    },
    maybeSingle: async () => answer(),
  }
  return query
}

function setupSupabaseLoad(workflowData: Record<string, unknown>) {
  // Default updated_at when callers don't supply one — keeps the new
  // optimistic-locking code path happy without forcing every existing
  // fixture to opt in. Owned by the signed-in "u1" unless a fixture says
  // otherwise.
  const withUpdatedAt = { updated_at: "2026-01-01T00:00:00Z", user_id: "u1", ...workflowData }
  mockSupabaseFrom.mockReturnValue({
    select: () => rowQuery(withUpdatedAt),
    update: () => ({
      eq: () => ({
        // Direct await path (legacy `await .update(...).eq(...)`).
        error: null,
        // New chain: `.eq(...).select("updated_at, version").maybeSingle()`
        // for the side-save after node-result sync, and (after one more
        // `.eq` for optimistic locking) for the save() path.
        // Honours the requested columns like PostgREST does — a select that
        // forgets `version` gets a row without it.
        select: (cols: string) => ({
          maybeSingle: async () => ({
            data: cols.includes("version")
              ? { updated_at: "2026-01-02T00:00:00Z", version: 7 }
              : { updated_at: "2026-01-02T00:00:00Z" },
            error: null,
          }),
        }),
        eq: () => ({
          select: (cols: string) => ({
            maybeSingle: async () => ({
              data: cols.includes("version")
                ? { updated_at: "2026-01-02T00:00:00Z", version: 7 }
                : { updated_at: "2026-01-02T00:00:00Z" },
              error: null,
            }),
          }),
        }),
      }),
    }),
  })
}

/**
 * Extract the synced nodes from the second loadWorkflow call.
 * The load function calls loadWorkflow twice:
 *   1. Clear call: loadWorkflow(id, "", [], [], [])
 *   2. Data call:  loadWorkflow(id, name, syncedNodes, edges, charDefs, flowTemplates)
 * We want the nodes from the second call.
 */
function getSyncedNodes(): Record<string, unknown>[] {
  const calls = mockLoadWorkflow.mock.calls
  const lastCall = calls[calls.length - 1]
  return lastCall[2] as Record<string, unknown>[]
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("useWorkflowPersistence — syncNodeResultsFromDB (via load)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetBatchJobStatus.mockResolvedValue([])
  })

  // -----------------------------------------------------------------------
  // No-sync scenarios
  // -----------------------------------------------------------------------

  it("passes through nodes unchanged when none are running or pending", async () => {
    const nodes = [
      makeNode({ id: "n1", data: { label: "Img", executionStatus: "completed" } }),
      makeNode({ id: "n2", data: { label: "Img2", executionStatus: "idle" } }),
    ]
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    expect(mockGetBatchJobStatus).not.toHaveBeenCalled()
    const synced = getSyncedNodes()
    expect(synced).toHaveLength(2)
    expect((synced[0].data as Record<string, unknown>).executionStatus).toBe("completed")
    expect((synced[1].data as Record<string, unknown>).executionStatus).toBe("idle")
  })

  it("does not call getBatchJobStatus for empty node arrays", async () => {
    setupSupabaseLoad({ id: "w1", name: "Test", nodes: [], edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    expect(mockGetBatchJobStatus).not.toHaveBeenCalled()
  })

  it("hands the store the row's whole settings column — keys the editor does not manage included — as the base a full save writes back", async () => {
    // The store keeps it as `lastSavedSnapshot.storedSettings`; a load that
    // dropped this argument would bring back the save that erased an
    // assistant's conversation record.
    const conversation = { client: "claude-code", clientName: "Claude Code (nodaro)", key: null, startedAt: "T0", lastActivityAt: "T0", steps: 1 }
    const settings = { characterDefinitions: [], mcpConversation: conversation, viewport: null }
    setupSupabaseLoad({ id: "w1", name: "Test", nodes: [], edges: [], settings })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const calls = mockLoadWorkflow.mock.calls
    expect(calls[calls.length - 1]![8]).toEqual(settings)
  })

  it("drops a paid run's mark found in a row: a load has no run out to hold the freeze back", async () => {
    // Nothing saves one (it is transient); this is the belt that makes "a
    // reload starts without it" hold whatever wrote the row.
    const nodes = [
      makeNode({ id: "n1", data: { label: "Img", executionStatus: "completed", __runsInFlight: ["run-1"] } }),
      makeNode({ id: "n2", data: { label: "Img2", executionStatus: "idle", __listRunning: true, __runsInFlight: ["run-2"] } }),
      makeNode({ id: "n3", data: { label: "Img3", executionStatus: "idle" } }),
    ]
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const synced = getSyncedNodes().map((n) => n.data as Record<string, unknown>)
    expect(synced.filter((d) => "__runsInFlight" in d)).toEqual([])
    expect(synced.map((d) => d.label)).toEqual(["Img", "Img2", "Img3"])
    expect(synced[1].__listRunning).toBe(false)
  })

  // -----------------------------------------------------------------------
  // Reset to idle (no valid job IDs)
  // -----------------------------------------------------------------------

  it("resets running nodes to idle when no valid job IDs exist", async () => {
    const nodes = [
      makeNode({
        id: "n1",
        data: { label: "Img", executionStatus: "running" },
      }),
    ]
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    expect(mockGetBatchJobStatus).not.toHaveBeenCalled()
    const synced = getSyncedNodes()
    expect((synced[0].data as Record<string, unknown>).executionStatus).toBe("idle")
  })

  it("resets pending nodes to idle when no valid job IDs exist", async () => {
    const nodes = [
      makeNode({
        id: "n1",
        data: { label: "Img", executionStatus: "pending" },
      }),
    ]
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const synced = getSyncedNodes()
    expect((synced[0].data as Record<string, unknown>).executionStatus).toBe("idle")
  })

  it("ignores non-UUID jobIds in generatedResults", async () => {
    const nodes = [
      makeNode({
        id: "n1",
        data: {
          label: "Img",
          executionStatus: "running",
          generatedResults: [
            { url: "img.png", timestamp: "2024-01-01", jobId: "not-a-uuid" },
            { url: "img2.png", timestamp: "2024-01-02", jobId: "local-123" },
          ],
        },
      }),
    ]
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    // No valid UUIDs found, so it resets to idle without API call
    expect(mockGetBatchJobStatus).not.toHaveBeenCalled()
    const synced = getSyncedNodes()
    expect((synced[0].data as Record<string, unknown>).executionStatus).toBe("idle")
  })

  // -----------------------------------------------------------------------
  // Completed jobs — various output types
  // -----------------------------------------------------------------------

  it("updates completed job with imageUrl", async () => {
    const nodes = [
      makeNode({
        id: "n1",
        type: "generate-image",
        data: {
          label: "Img",
          executionStatus: "running",
          currentJobId: VALID_UUID,
          generatedResults: [],
        },
      }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([
      {
        id: VALID_UUID,
        status: "completed",
        output_data: { imageUrl: "https://cdn.example.com/img.png" },
        error_message: null,
      },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const synced = getSyncedNodes()
    const data = synced[0].data as Record<string, unknown>
    expect(data.executionStatus).toBe("completed")
    expect(data.generatedImageUrl).toBe("https://cdn.example.com/img.png")
    expect(data.activeResultIndex).toBe(0)
    expect(data.currentJobId).toBeUndefined()
  })

  it("advances BOTH cursors after the side-save so the next save keeps the integer CAS", async () => {
    // The side-save bumps `version`. Capturing only `updated_at` left
    // `loadedVersion` null, which demoted the next save to the updated_at
    // string CAS — and any updated_at-only write (a thumbnail, a share
    // toggle) then failed it as "updated on another device".
    const nodes = [
      makeNode({
        id: "n1",
        type: "generate-image",
        data: { label: "Img", executionStatus: "running", currentJobId: VALID_UUID, generatedResults: [] },
      }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([
      { id: VALID_UUID, status: "completed", output_data: { imageUrl: "https://cdn.example.com/img.png" }, error_message: null },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {}, version: 6 })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    // The initial SELECT sets the row's cursors, then the side-save's
    // returned row advances both — never back to null.
    expect(mockSetLoadedVersion).toHaveBeenCalledWith(6)
    expect(mockSetLoadedUpdatedAt).toHaveBeenLastCalledWith("2026-01-02T00:00:00Z")
    expect(mockSetLoadedVersion).toHaveBeenLastCalledWith(7)
  })

  it("the side-save is pinned to the version the load read, and a miss leaves both cursors where the load set them", async () => {
    // Unpinned, the side-save landed over a step another writer made between
    // the load and this write (an assistant's, on a conversation flow — the
    // realtime subscription is not open yet), and the cursor moved past that
    // step while the stored settings column stayed the load's: the next full
    // save then wrote that writer's settings keys back through a CAS that
    // passed. Pinned, the row that moved is a 0-row miss, nothing advances,
    // and the next save conflicts and rebases on the fresh row.
    const nodes = [
      makeNode({
        id: "n1",
        type: "generate-image",
        data: { label: "Img", executionStatus: "running", currentJobId: VALID_UUID, generatedResults: [] },
      }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([
      { id: VALID_UUID, status: "completed", output_data: { imageUrl: "https://cdn.example.com/img.png" }, error_message: null },
    ])
    const filters: Array<[string, unknown]> = []
    const row = { id: "w1", name: "Test", nodes, edges: [], settings: {}, version: 6, updated_at: "2026-01-01T00:00:00Z", user_id: "u1" }
    const miss = {
      eq: (col: string, val: unknown) => {
        filters.push([col, val])
        return miss
      },
      // The row moved: the pinned UPDATE matches nothing.
      select: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
    }
    mockSupabaseFrom.mockReturnValue({
      select: () => rowQuery(row),
      update: () => miss,
    })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    expect(filters).toContainEqual(["id", "w1"])
    expect(filters).toContainEqual(["version", 6])
    expect(mockSetLoadedVersion).toHaveBeenLastCalledWith(6)
    expect(mockSetLoadedUpdatedAt).toHaveBeenLastCalledWith("2026-01-01T00:00:00Z")
  })

  it("updates completed job with videoUrl", async () => {
    const nodes = [
      makeNode({
        id: "n1",
        type: "image-to-video",
        data: {
          label: "Vid",
          executionStatus: "running",
          currentJobId: VALID_UUID,
          generatedResults: [],
        },
      }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([
      {
        id: VALID_UUID,
        status: "completed",
        output_data: { videoUrl: "https://cdn.example.com/vid.mp4" },
        error_message: null,
      },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const data = getSyncedNodes()[0].data as Record<string, unknown>
    expect(data.executionStatus).toBe("completed")
    expect(data.generatedVideoUrl).toBe("https://cdn.example.com/vid.mp4")
  })

  it("restores a published post's link on the unified publish node too", async () => {
    const nodes = [
      makeNode({
        id: "n1",
        type: "publish-social",
        data: { label: "Publish", executionStatus: "running", currentJobId: VALID_UUID, generatedResults: [] },
      }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([
      {
        id: VALID_UUID,
        status: "completed",
        output_data: { platformPostId: "page-1_post-1", platformPostUrl: "https://www.facebook.com/page-1_post-1" },
        error_message: null,
      },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const data = getSyncedNodes()[0].data as Record<string, unknown>
    expect(data.executionStatus).toBe("completed")
    expect(data.platformPostUrl).toBe("https://www.facebook.com/page-1_post-1")
    expect(data.platformPostId).toBe("page-1_post-1")
  })

  it("updates completed job with audioUrl", async () => {
    const nodes = [
      makeNode({
        id: "n1",
        type: "text-to-speech",
        data: {
          label: "TTS",
          executionStatus: "running",
          currentJobId: VALID_UUID,
          generatedResults: [],
        },
      }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([
      {
        id: VALID_UUID,
        status: "completed",
        output_data: { audioUrl: "https://cdn.example.com/audio.mp3" },
        error_message: null,
      },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const data = getSyncedNodes()[0].data as Record<string, unknown>
    expect(data.executionStatus).toBe("completed")
    expect(data.generatedAudioUrl).toBe("https://cdn.example.com/audio.mp3")
  })

  it("updates completed job with script output", async () => {
    const nodes = [
      makeNode({
        id: "n1",
        type: "generate-script",
        data: {
          label: "Script",
          executionStatus: "running",
          currentJobId: VALID_UUID,
          generatedResults: [],
        },
      }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([
      {
        id: VALID_UUID,
        status: "completed",
        output_data: { script: { scenes: [{ title: "Intro" }] } },
        error_message: null,
      },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const data = getSyncedNodes()[0].data as Record<string, unknown>
    expect(data.executionStatus).toBe("completed")
    expect(data.generatedScript).toEqual({ scenes: [{ title: "Intro" }] })
  })

  // -----------------------------------------------------------------------
  // Entity nodes — use sourceImageUrl instead of generatedImageUrl
  // -----------------------------------------------------------------------

  it.each(["character", "face", "object", "location"])(
    "uses sourceImageUrl for %s entity node",
    async (nodeType) => {
      const nodes = [
        makeNode({
          id: "n1",
          type: nodeType,
          data: {
            label: nodeType,
            executionStatus: "running",
            currentJobId: VALID_UUID,
            generatedResults: [],
          },
        }),
      ]
      mockGetBatchJobStatus.mockResolvedValue([
        {
          id: VALID_UUID,
          status: "completed",
          output_data: { imageUrl: "https://cdn.example.com/entity.png" },
          error_message: null,
        },
      ])
      setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

      const { result } = renderHook(() => useWorkflowPersistence("p1"))
      await act(async () => {
        await result.current.load("w1")
      })

      const data = getSyncedNodes()[0].data as Record<string, unknown>
      expect(data.sourceImageUrl).toBe("https://cdn.example.com/entity.png")
      expect(data.generatedImageUrl).toBeUndefined()
    },
  )

  // -----------------------------------------------------------------------
  // Failed jobs
  // -----------------------------------------------------------------------

  it("sets failed status with error message", async () => {
    const nodes = [
      makeNode({
        id: "n1",
        data: {
          label: "Img",
          executionStatus: "running",
          currentJobId: VALID_UUID,
          generatedResults: [],
        },
      }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([
      {
        id: VALID_UUID,
        status: "failed",
        output_data: null,
        error_message: "Out of memory",
      },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const data = getSyncedNodes()[0].data as Record<string, unknown>
    expect(data.executionStatus).toBe("failed")
    expect(data.errorMessage).toBe("Out of memory")
    expect(data.currentJobId).toBeUndefined()
  })

  it("uses default error message when error_message is null", async () => {
    const nodes = [
      makeNode({
        id: "n1",
        data: {
          label: "Img",
          executionStatus: "running",
          currentJobId: VALID_UUID,
          generatedResults: [],
        },
      }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([
      {
        id: VALID_UUID,
        status: "failed",
        output_data: null,
        error_message: null,
      },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const data = getSyncedNodes()[0].data as Record<string, unknown>
    expect(data.executionStatus).toBe("failed")
    expect(data.errorMessage).toBe("Job failed")
  })

  it.each<[string, Record<string, unknown>]>([
    ["a reason and a step: the node says the job's sentence, its hint kept for the offer", { kind: "credits", code: "external_wallet_denied", reason: "payg_payment", offer: "enable_payg", actionUrl: "https://wallet.example/payg" }],
    ["nothing: the node says the job's sentence, as before", { kind: "credits", code: "external_wallet_denied" }],
  ])("a job a deployment's wallet declined a step of, saying %s", async (_what, hint) => {
    const sentence = "The shared wallet could not authorize this generation."
    const nodes = [makeNode({ id: "n1", data: { label: "Img", executionStatus: "running", currentJobId: VALID_UUID, generatedResults: [] } })]
    mockGetBatchJobStatus.mockResolvedValue([{ id: VALID_UUID, status: "failed", output_data: null, error_message: sentence, error_hint: hint }])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const data = getSyncedNodes()[0].data as Record<string, unknown>
    expect(data.executionStatus).toBe("failed")
    // What a reload shows, and what the next save keeps: the decline's own sentence, never the wallet's words.
    expect(data.errorMessage).toBe(sentence)
    expect(data.errorHint).toEqual(hint)
    // The wallet's reason is told only by the run that met it (transient), never by a reload.
    expect(data.walletRefusal).toBeUndefined()
  })

  // -----------------------------------------------------------------------
  // Cancelled jobs
  // -----------------------------------------------------------------------

  it("resets cancelled jobs to idle", async () => {
    const nodes = [
      makeNode({
        id: "n1",
        data: {
          label: "Img",
          executionStatus: "running",
          currentJobId: VALID_UUID,
          generatedResults: [],
        },
      }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([
      {
        id: VALID_UUID,
        status: "cancelled",
        output_data: null,
        error_message: null,
      },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const data = getSyncedNodes()[0].data as Record<string, unknown>
    expect(data.executionStatus).toBe("idle")
    expect(data.currentJobId).toBeUndefined()
  })

  // -----------------------------------------------------------------------
  // Still-running jobs (pending/processing status)
  // -----------------------------------------------------------------------

  it("returns still-running jobs for processing status", async () => {
    const nodes = [
      makeNode({
        id: "n1",
        type: "generate-image",
        data: {
          label: "Img",
          executionStatus: "running",
          currentJobId: VALID_UUID,
          generatedResults: [],
        },
      }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([
      {
        id: VALID_UUID,
        status: "processing",
        output_data: null,
        error_message: null,
      },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    let loadResult: { success: boolean; stillRunningJobs?: { nodeId: string; jobId: string; nodeType: string }[] } | undefined
    await act(async () => {
      loadResult = await result.current.load("w1")
    })

    expect(loadResult!.stillRunningJobs).toHaveLength(1)
    expect(loadResult!.stillRunningJobs![0]).toEqual({
      nodeId: "n1",
      jobId: VALID_UUID,
      nodeType: "generate-image",
    })
  })

  it("a job HELD in pending_review keeps polling AND re-paints its overlay flag (persisted-run-state branch)", async () => {
    // `pending_review` is in-flight, so polling must be restored like any other
    // in-flight status. But a hold can last hours: nothing would re-derive the
    // overlay until the next tick, so the flag must be written immediately.
    //
    // NOTE ON SCOPE — this pins syncNodeResultsFromDB, which fires only when a
    // node ALREADY carries `executionStatus: "running"` + `currentJobId` (an
    // in-memory re-load, or a legacy row saved before those keys became
    // transient). It is NOT the reload path: every save strips both keys, so
    // after a real refresh this branch sees nothing. The reload is covered by
    // "RELOAD: a HELD job older than the 30-min horizon is re-adopted from the
    // executions list" in the Gap-3 describe below — this test used to claim
    // that coverage and did not have it.
    const nodes = [
      makeNode({
        id: "n1",
        type: "generate-image",
        data: {
          label: "Img",
          executionStatus: "running",
          currentJobId: VALID_UUID,
          generatedResults: [],
        },
      }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([
      { id: VALID_UUID, status: "pending_review", output_data: null, error_message: null },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    let loadResult: { success: boolean; stillRunningJobs?: { nodeId: string; jobId: string; nodeType: string }[] } | undefined
    await act(async () => {
      loadResult = await result.current.load("w1")
    })

    expect(loadResult!.stillRunningJobs).toEqual([
      { nodeId: "n1", jobId: VALID_UUID, nodeType: "generate-image" },
    ])
    const data = getSyncedNodes()[0].data as Record<string, unknown>
    expect(data.jobAwaitingReview).toBe(true)
    // Still running — the overlay's liveness gate depends on this.
    expect(data.executionStatus).toBe("running")
  })

  it("a REJECTED hold (pending_review -> failed) clears the flag on reload", async () => {
    const nodes = [
      makeNode({
        id: "n1",
        type: "generate-image",
        data: {
          label: "Img",
          executionStatus: "running",
          currentJobId: VALID_UUID,
          jobAwaitingReview: true,
          generatedResults: [],
        },
      }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([
      {
        id: VALID_UUID,
        status: "failed",
        output_data: null,
        error_message: "Blocked by content policy",
        error_hint: { kind: "policy-block", policyId: "example-policy", reason: "Blocked by content policy", hookPoint: "result" },
      },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const data = getSyncedNodes()[0].data as Record<string, unknown>
    expect(data.executionStatus).toBe("failed")
    expect(data.jobAwaitingReview).toBeUndefined()
    expect(data.errorHint).toEqual({
      kind: "policy-block",
      policyId: "example-policy",
      reason: "Blocked by content policy",
      hookPoint: "result",
    })
  })

  it("a failed job's provider words (error_detail) land on the node beside the sentence, and a job without them leaves none", async () => {
    const words = "task failed: [400] Request blocked: The uploaded image may contain protected or restricted IP content."
    const nodes = [
      makeNode({ id: "n1", data: { label: "Img", executionStatus: "running", currentJobId: VALID_UUID, generatedResults: [] } }),
      makeNode({ id: "n2", data: { label: "Img2", executionStatus: "running", currentJobId: VALID_UUID_2, generatedResults: [] } }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([
      {
        id: VALID_UUID,
        status: "failed",
        output_data: null,
        error_message: "The video model declined one of your pictures as possibly copyrighted. Try a different picture.",
        error_detail: words,
      },
      { id: VALID_UUID_2, status: "failed", output_data: null, error_message: "Provider timeout", error_detail: null },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const synced = getSyncedNodes()
    const first = synced[0].data as Record<string, unknown>
    const second = synced[1].data as Record<string, unknown>
    expect(first.executionStatus).toBe("failed")
    expect(first.errorDetail).toBe(words)
    expect(second.errorDetail).toBeUndefined()
  })

  it("returns still-running jobs for pending status", async () => {
    const nodes = [
      makeNode({
        id: "n1",
        type: "generate-image",
        data: {
          label: "Img",
          executionStatus: "running",
          currentJobId: VALID_UUID,
          generatedResults: [],
        },
      }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([
      {
        id: VALID_UUID,
        status: "pending",
        output_data: null,
        error_message: null,
      },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    let loadResult: { success: boolean; stillRunningJobs?: { nodeId: string; jobId: string; nodeType: string }[] } | undefined
    await act(async () => {
      loadResult = await result.current.load("w1")
    })

    expect(loadResult!.stillRunningJobs).toHaveLength(1)
    expect(loadResult!.stillRunningJobs![0].jobId).toBe(VALID_UUID)
  })

  // -----------------------------------------------------------------------
  // Job not found in API response
  // -----------------------------------------------------------------------

  it("resets node to idle when job is not found in API response", async () => {
    const nodes = [
      makeNode({
        id: "n1",
        data: {
          label: "Img",
          executionStatus: "running",
          currentJobId: VALID_UUID,
          generatedResults: [],
        },
      }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const data = getSyncedNodes()[0].data as Record<string, unknown>
    expect(data.executionStatus).toBe("idle")
    expect(data.currentJobId).toBeUndefined()
  })

  // -----------------------------------------------------------------------
  // API error handling
  // -----------------------------------------------------------------------

  it("returns nodes unchanged when getBatchJobStatus throws a network error", async () => {
    const nodes = [
      makeNode({
        id: "n1",
        data: {
          label: "Img",
          executionStatus: "running",
          currentJobId: VALID_UUID,
          generatedResults: [],
        },
      }),
    ]
    mockGetBatchJobStatus.mockRejectedValue(new Error("Network error"))
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    // On API failure, nodes pass through unchanged
    const data = getSyncedNodes()[0].data as Record<string, unknown>
    expect(data.executionStatus).toBe("running")
  })

  it("returns nodes unchanged when getBatchJobStatus throws AbortError", async () => {
    const abortError = new DOMException("Aborted", "AbortError")
    const nodes = [
      makeNode({
        id: "n1",
        data: {
          label: "Img",
          executionStatus: "running",
          currentJobId: VALID_UUID,
          generatedResults: [],
        },
      }),
    ]
    mockGetBatchJobStatus.mockRejectedValue(abortError)
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const data = getSyncedNodes()[0].data as Record<string, unknown>
    expect(data.executionStatus).toBe("running")
  })

  // -----------------------------------------------------------------------
  // Multiple nodes with different outcomes
  // -----------------------------------------------------------------------

  it("handles multiple running nodes with different job outcomes", async () => {
    const nodes = [
      makeNode({
        id: "n1",
        type: "generate-image",
        data: {
          label: "Img1",
          executionStatus: "running",
          currentJobId: VALID_UUID,
          generatedResults: [],
        },
      }),
      makeNode({
        id: "n2",
        type: "image-to-video",
        data: {
          label: "Vid",
          executionStatus: "running",
          currentJobId: VALID_UUID_2,
          generatedResults: [],
        },
      }),
      makeNode({
        id: "n3",
        type: "text-prompt",
        data: { label: "Text", executionStatus: "completed" },
      }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([
      {
        id: VALID_UUID,
        status: "completed",
        output_data: { imageUrl: "https://cdn.example.com/img.png" },
        error_message: null,
      },
      {
        id: VALID_UUID_2,
        status: "failed",
        output_data: null,
        error_message: "Render error",
      },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const synced = getSyncedNodes()
    // First node: completed with image
    const data1 = synced[0].data as Record<string, unknown>
    expect(data1.executionStatus).toBe("completed")
    expect(data1.generatedImageUrl).toBe("https://cdn.example.com/img.png")

    // Second node: failed with error
    const data2 = synced[1].data as Record<string, unknown>
    expect(data2.executionStatus).toBe("failed")
    expect(data2.errorMessage).toBe("Render error")

    // Third node: untouched (was already completed)
    const data3 = synced[2].data as Record<string, unknown>
    expect(data3.executionStatus).toBe("completed")
  })

  it("deduplicates job IDs across multiple nodes sharing the same job", async () => {
    const nodes = [
      makeNode({
        id: "n1",
        type: "generate-image",
        data: {
          label: "Img1",
          executionStatus: "running",
          currentJobId: VALID_UUID,
          generatedResults: [],
        },
      }),
      makeNode({
        id: "n2",
        type: "generate-image",
        data: {
          label: "Img2",
          executionStatus: "running",
          currentJobId: VALID_UUID,
          generatedResults: [],
        },
      }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([
      {
        id: VALID_UUID,
        status: "completed",
        output_data: { imageUrl: "https://cdn.example.com/img.png" },
        error_message: null,
      },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    // getBatchJobStatus should be called once with deduplicated IDs
    expect(mockGetBatchJobStatus).toHaveBeenCalledTimes(1)
    expect(mockGetBatchJobStatus).toHaveBeenCalledWith([VALID_UUID])
  })

  // -----------------------------------------------------------------------
  // Job ID sourcing (currentJobId vs generatedResults)
  // -----------------------------------------------------------------------

  it("prefers currentJobId over generatedResults jobId", async () => {
    const otherUuid = "c3d4e5f6-a7b8-9012-cdef-123456789012"
    const nodes = [
      makeNode({
        id: "n1",
        type: "generate-image",
        data: {
          label: "Img",
          executionStatus: "running",
          currentJobId: VALID_UUID,
          generatedResults: [
            { url: "old.png", timestamp: "2024-01-01", jobId: otherUuid },
          ],
        },
      }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([
      {
        id: VALID_UUID,
        status: "completed",
        output_data: { imageUrl: "https://cdn.example.com/new.png" },
        error_message: null,
      },
      {
        id: otherUuid,
        status: "completed",
        output_data: { imageUrl: "https://cdn.example.com/old.png" },
        error_message: null,
      },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    // Should use the result from currentJobId, not the generatedResults jobId
    const data = getSyncedNodes()[0].data as Record<string, unknown>
    expect(data.generatedImageUrl).toBe("https://cdn.example.com/new.png")
  })

  it("falls back to most recent generatedResult jobId when currentJobId is absent", async () => {
    const nodes = [
      makeNode({
        id: "n1",
        type: "generate-image",
        data: {
          label: "Img",
          executionStatus: "running",
          generatedResults: [
            { url: "", timestamp: "2024-01-01", jobId: VALID_UUID },
          ],
        },
      }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([
      {
        id: VALID_UUID,
        status: "completed",
        output_data: { imageUrl: "https://cdn.example.com/result.png" },
        error_message: null,
      },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const data = getSyncedNodes()[0].data as Record<string, unknown>
    expect(data.executionStatus).toBe("completed")
    expect(data.generatedImageUrl).toBe("https://cdn.example.com/result.png")
  })

  // -----------------------------------------------------------------------
  // generatedResults update behavior
  // -----------------------------------------------------------------------

  it("prepends a result entry when currentJobId has no matching result", async () => {
    const nodes = [
      makeNode({
        id: "n1",
        type: "generate-image",
        data: {
          label: "Img",
          executionStatus: "running",
          currentJobId: VALID_UUID,
          generatedResults: [],
        },
      }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([
      {
        id: VALID_UUID,
        status: "completed",
        output_data: { imageUrl: "https://cdn.example.com/img.png" },
        error_message: null,
      },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const data = getSyncedNodes()[0].data as Record<string, unknown>
    const results = data.generatedResults as { url: string; jobId: string }[]
    expect(results).toHaveLength(1)
    expect(results[0].url).toBe("https://cdn.example.com/img.png")
    expect(results[0].jobId).toBe(VALID_UUID)
  })

  it("updates first result URL when it matches the job and has no URL", async () => {
    const nodes = [
      makeNode({
        id: "n1",
        type: "generate-image",
        data: {
          label: "Img",
          executionStatus: "running",
          currentJobId: VALID_UUID,
          generatedResults: [
            { url: "", timestamp: "2024-01-01", jobId: VALID_UUID },
          ],
        },
      }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([
      {
        id: VALID_UUID,
        status: "completed",
        output_data: { imageUrl: "https://cdn.example.com/img.png" },
        error_message: null,
      },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const data = getSyncedNodes()[0].data as Record<string, unknown>
    const results = data.generatedResults as { url: string; jobId: string }[]
    // Should update the existing entry, not add a duplicate
    expect(results).toHaveLength(1)
    expect(results[0].url).toBe("https://cdn.example.com/img.png")
  })

  // -----------------------------------------------------------------------
  // load() return value
  // -----------------------------------------------------------------------

  it("returns success: true with empty stillRunningJobs when all jobs resolved", async () => {
    const nodes = [
      makeNode({
        id: "n1",
        data: {
          label: "Img",
          executionStatus: "running",
          currentJobId: VALID_UUID,
          generatedResults: [],
        },
      }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([
      {
        id: VALID_UUID,
        status: "completed",
        output_data: { imageUrl: "https://cdn.example.com/img.png" },
        error_message: null,
      },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    let loadResult: { success: boolean; stillRunningJobs?: unknown[] } | undefined
    await act(async () => {
      loadResult = await result.current.load("w1")
    })

    expect(loadResult!.success).toBe(true)
    expect(loadResult!.stillRunningJobs).toHaveLength(0)
  })

  it("returns success: false when supabase fetch fails", async () => {
    mockSupabaseFrom.mockReturnValue({
      select: () => rowQuery(null, { message: "Not found" }),
    })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    let loadResult: { success: boolean; error?: string } | undefined
    await act(async () => {
      loadResult = await result.current.load("w1")
    })

    expect(loadResult!.success).toBe(false)
    expect(loadResult!.error).toBe("Not found")
  })
})

// ===========================================================================
// Single-node restore via load() (Gap 3)
//
// After a page reload a per-node Run's transient run-state (executionStatus /
// currentJobId / currentJobProgress) is gone (stripped on save). load() refetches
// it from the jobs table via the merged executions list and re-hydrates the
// canvas — proven here end-to-end (the pure decision logic is unit-tested in
// lib/__tests__/single-node-restore.test.ts).
// ===========================================================================

describe("useWorkflowPersistence — single-node restore via load (Gap 3)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetBatchJobStatus.mockResolvedValue([])
  })

  function singleNodeJob(opts: { jobId: string; nodeId: string; progress?: number; nodeType?: string }) {
    return {
      id: opts.jobId,
      triggerType: "single-node",
      status: "running",
      createdAt: new Date().toISOString(),
      nodeStates: {
        [opts.nodeId]: {
          nodeId: opts.nodeId,
          jobId: opts.jobId,
          status: "running",
          progress: opts.progress ?? 0,
          nodeType: opts.nodeType ?? "generate-image",
        },
      },
    }
  }

  // active list returns `items`; a `completed`-status query returns nothing.
  function mockActive(items: unknown[]) {
    mockListWorkflowExecutions.mockImplementation((_id: string, opts: { status?: string }) =>
      Promise.resolve({ data: opts?.status?.includes("completed") ? [] : items }),
    )
  }

  it("restores a running single-node job onto its canvas node (run-state + stillRunningJobs)", async () => {
    setupSupabaseLoad({
      id: "w1",
      name: "WF",
      nodes: [makeNode({ id: "n1", data: { label: "Img", executionStatus: "idle" } })],
      edges: [],
    })
    mockActive([singleNodeJob({ jobId: VALID_UUID, nodeId: "n1", progress: 55 })])

    let loadResult: Awaited<ReturnType<ReturnType<typeof useWorkflowPersistence>["load"]>> | undefined
    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      loadResult = await result.current.load("w1")
    })

    // Feeds restorePollingForRunningJobs in the editor.
    expect(loadResult!.stillRunningJobs).toEqual([
      { nodeId: "n1", jobId: VALID_UUID, nodeType: "generate-image" },
    ])
    // Canvas node re-hydrated so it shows running AND the restored poll's abandon
    // guard (data.currentJobId === jobId) holds.
    const n1 = getSyncedNodes().find((n) => (n as { id: string }).id === "n1") as { data: Record<string, unknown> }
    expect(n1.data.executionStatus).toBe("running")
    expect(n1.data.currentJobId).toBe(VALID_UUID)
    expect(n1.data.currentJobProgress).toBe(55)
  })

  it("RELOAD: a HELD job older than the 30-min horizon is re-adopted from the executions list", async () => {
    // The real post-reload shape: the persisted node carries NO transient
    // run-state (executionStatus / currentJobId are stripped on every save), so
    // syncNodeResultsFromDB has nothing to look at and the ONLY path back to a
    // held job is the merged executions list. Before this fix the backend never
    // returned the row (its `running` filter mapped to `processing` alone) and
    // the age bound would have dropped it anyway — so the node painted idle
    // with no overlay and no poll, and re-running it opened a SECOND
    // reservation while the first sat parked with credits held.
    setupSupabaseLoad({
      id: "w1",
      name: "WF",
      nodes: [makeNode({ id: "n1", data: { label: "Img" } })],
      edges: [],
    })
    mockActive([
      {
        id: VALID_UUID,
        triggerType: "single-node",
        status: "pending_review",
        createdAt: new Date(Date.now() - 31 * 60 * 1000).toISOString(),
        nodeStates: {
          n1: {
            nodeId: "n1",
            jobId: VALID_UUID,
            status: "pending_review",
            awaitingReview: true,
            progress: 90,
            nodeType: "generate-image",
          },
        },
      },
    ])

    let loadResult: Awaited<ReturnType<ReturnType<typeof useWorkflowPersistence>["load"]>> | undefined
    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      loadResult = await result.current.load("w1")
    })

    // Proof it came through the RESTORE path, not the (dead-after-a-reload)
    // persisted-run-state sync branch: with no transient keys there is nothing
    // for syncNodeResultsFromDB to batch-check.
    expect(mockGetBatchJobStatus).not.toHaveBeenCalled()

    // Polling is restored, so an approve/reject lands on the canvas.
    expect(loadResult!.stillRunningJobs).toEqual([
      { nodeId: "n1", jobId: VALID_UUID, nodeType: "generate-image" },
    ])
    const n1 = getSyncedNodes().find((n) => (n as { id: string }).id === "n1") as { data: Record<string, unknown> }
    expect(n1.data.currentJobId).toBe(VALID_UUID)
    // Live, so the overlay's `executionStatus === "running"` gate passes...
    expect(n1.data.executionStatus).toBe("running")
    // ...and the card explains itself on the FIRST paint, not 2s later.
    expect(n1.data.jobAwaitingReview).toBe(true)
  })

  it("RELOAD: a non-held job older than the horizon is still left to the reconcile cron", async () => {
    setupSupabaseLoad({
      id: "w1",
      name: "WF",
      nodes: [makeNode({ id: "n1", data: { label: "Img" } })],
      edges: [],
    })
    mockActive([
      {
        ...singleNodeJob({ jobId: VALID_UUID, nodeId: "n1" }),
        createdAt: new Date(Date.now() - 31 * 60 * 1000).toISOString(),
      },
    ])

    let loadResult: Awaited<ReturnType<ReturnType<typeof useWorkflowPersistence>["load"]>> | undefined
    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      loadResult = await result.current.load("w1")
    })

    expect(loadResult!.stillRunningJobs).toEqual([])
    const n1 = getSyncedNodes().find((n) => (n as { id: string }).id === "n1") as { data: Record<string, unknown> }
    expect(n1.data.currentJobId).toBeUndefined()
  })

  it("does NOT restore a fan-out (list) node — stays idle, no poll", async () => {
    setupSupabaseLoad({
      id: "w1",
      name: "WF",
      nodes: [makeNode({ id: "n1", type: "list", data: { label: "List", executionStatus: "idle" } })],
      edges: [],
    })
    mockActive([singleNodeJob({ jobId: VALID_UUID, nodeId: "n1" })])

    let loadResult: Awaited<ReturnType<ReturnType<typeof useWorkflowPersistence>["load"]>> | undefined
    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      loadResult = await result.current.load("w1")
    })

    expect(loadResult!.stillRunningJobs).toEqual([])
    const n1 = getSyncedNodes().find((n) => (n as { id: string }).id === "n1") as { data: Record<string, unknown> }
    expect(n1.data.executionStatus).toBe("idle")
    expect(n1.data.currentJobId).toBeUndefined()
  })

  it("MULTI-TAB: the side-save never persists restored transient run-state", async () => {
    // Capture the side-save payload. An active orchestrator execution forces
    // nodesChanged=true (so the side-save fires), alongside a single-node restore.
    const captured: { nodes?: Array<{ data?: Record<string, unknown> }> } = {}
    mockSupabaseFrom.mockReturnValue({
      select: () => rowQuery({ updated_at: "2026-01-01T00:00:00Z", user_id: "u1", id: "w1", name: "WF", nodes: [makeNode({ id: "n0", data: { executionStatus: "idle" } }), makeNode({ id: "n1", data: { executionStatus: "idle" } })], edges: [] }),
      update: (payload: { nodes?: Array<{ data?: Record<string, unknown> }> }) => {
        if (payload?.nodes) captured.nodes = payload.nodes
        return {
          eq: () => ({
            error: null,
            select: () => ({ maybeSingle: async () => ({ data: { updated_at: "2026-01-02T00:00:00Z" }, error: null }) }),
            eq: () => ({ select: () => ({ maybeSingle: async () => ({ data: { updated_at: "2026-01-02T00:00:00Z" }, error: null }) }) }),
          }),
        }
      },
    })
    mockActive([
      { id: "exec-1", triggerType: "manual", status: "running", createdAt: new Date().toISOString(), nodeStates: { n0: { status: "running" } } },
      singleNodeJob({ jobId: VALID_UUID, nodeId: "n1" }),
    ])

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    // The side-save ran (orchestrator → nodesChanged), but every transient
    // run-state key must have been stripped — no currentJobId / executionStatus
    // reaches the persisted graph (the autosave-freeze / cross-tab-dirty guard).
    expect(captured.nodes).toBeDefined()
    for (const n of captured.nodes!) {
      expect(n.data).not.toHaveProperty("currentJobId")
      expect(n.data).not.toHaveProperty("currentJobProgress")
      expect(n.data).not.toHaveProperty("executionStatus")
    }
  })
})

// ===========================================================================
// Terminal-execution restore via load
//
// A whole-workflow run that aborts on one bad node still generated — and
// billed — every node that finished before the abort. Those results live ONLY
// in workflow_executions.node_states until load() paints them onto the canvas.
// Restoring only `completed` executions dropped all of them and silently
// restored an OLDER successful run in their place (incident 2026-08-09:
// 5 images × 30 CR generated, canvas empty after reload).
// ===========================================================================

describe("useWorkflowPersistence — terminal-execution restore via load", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetBatchJobStatus.mockResolvedValue([])
  })

  /** Nothing active; the terminal-status query returns `items`. */
  function mockTerminal(items: unknown[]) {
    mockListWorkflowExecutions.mockImplementation((_id: string, opts: { status?: string }) =>
      Promise.resolve({ data: opts?.status === "pending,running,stopping" ? [] : items }),
    )
  }

  function failedRun(nodeStates: Record<string, unknown>) {
    return {
      id: "exec-failed",
      triggerType: "manual",
      status: "failed",
      createdAt: new Date().toISOString(),
      nodeStates,
    }
  }

  it("TERMINAL_RESTORABLE_STATUSES covers aborted runs but never discarded or live ones", () => {
    const statuses = TERMINAL_RESTORABLE_STATUSES.split(",")
    // The whole point of the fix: an aborted run's results are restorable.
    expect(statuses).toContain("failed")
    expect(statuses).toContain("timed_out")
    expect(statuses).toContain("completed")
    // Discard means "throw this away" — restoring would undo an explicit choice.
    expect(statuses).not.toContain("discarded")
    // Live runs belong to the active-orchestrator branch (restores polling).
    for (const live of ["pending", "running", "stopping"]) {
      expect(statuses).not.toContain(live)
    }
  })

  it("restores results from a FAILED run's completed nodes and skips the failed one", async () => {
    setupSupabaseLoad({
      id: "w1",
      name: "WF",
      nodes: [
        makeNode({ id: "ok1", data: { label: "A", executionStatus: "idle" } }),
        makeNode({ id: "ok2", data: { label: "B", executionStatus: "idle" } }),
        makeNode({ id: "bad", data: { label: "C", executionStatus: "idle" } }),
      ],
      edges: [],
    })
    mockTerminal([
      failedRun({
        ok1: { status: "completed", startedAt: RAN_AT, output: { imageUrl: "https://cdn.test/ok1.png" } },
        ok2: { status: "completed", startedAt: RAN_AT, output: { imageUrl: "https://cdn.test/ok2.png" } },
        bad: { status: "failed", error: "Invalid aspect ratio setting." },
      }),
    ])

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const byId = Object.fromEntries(
      getSyncedNodes().map((n) => [(n as { id: string }).id, (n as { data: Record<string, unknown> }).data]),
    )
    expect(byId.ok1.generatedImageUrl).toBe("https://cdn.test/ok1.png")
    expect(byId.ok2.generatedImageUrl).toBe("https://cdn.test/ok2.png")
    expect(byId.ok1.executionStatus).toBe("completed")
    // The node that actually failed must not be dressed up as completed.
    expect(byId.bad.generatedImageUrl).toBeUndefined()
    expect(byId.bad.executionStatus).not.toBe("completed")
  })

  it("a later single-node run does not shadow the orchestrator run's results", async () => {
    setupSupabaseLoad({
      id: "w1",
      name: "WF",
      nodes: [makeNode({ id: "ok1", data: { label: "A", executionStatus: "idle" } })],
      edges: [],
    })
    // Newest-first: the single-node row sorts ahead of the orchestrator run.
    // Taking [0] blind would read a nodeStates entry that carries no `output`
    // and restore nothing at all.
    mockTerminal([
      {
        id: VALID_UUID,
        triggerType: "single-node",
        status: "completed",
        createdAt: new Date().toISOString(),
        nodeStates: { ok1: { nodeId: "ok1", jobId: VALID_UUID, status: "completed" } },
      },
      failedRun({ ok1: { status: "completed", startedAt: RAN_AT, output: { imageUrl: "https://cdn.test/ok1.png" } } }),
    ])

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const ok1 = getSyncedNodes().find((n) => (n as { id: string }).id === "ok1") as {
      data: Record<string, unknown>
    }
    expect(ok1.data.generatedImageUrl).toBe("https://cdn.test/ok1.png")
  })

  // TA3 (c), decided 2026-10-04 and 2026-10-05: on a canvas with a render, a run
  // that ended while the editor was closed loads WHOLE onto every node it ran,
  // not only into empty slots — the plan and the preview stay a pair.
  it("loads the newest ended run onto a render and the plan it ran, over their older results, and marks them", async () => {
    const OLD = "https://cdn.test/old-preview.mp4"
    const NEW = "https://cdn.test/new-preview.mp4"
    const NEW_PLAN = { version: 1, segments: [{ id: "seg-0", inMs: 0, outMs: 1000, video: "src" }], dropped: [] }
    setupSupabaseLoad({
      id: "w1",
      name: "WF",
      nodes: [
        makeNode({ id: "plan", type: "edit-plan", data: { label: "Plan", generatedJson: { version: 1, segments: [], dropped: [] } } }),
        makeNode({ id: "cut", type: "apply-edl", data: { label: "Cut", output: "video", generatedVideoUrl: OLD, generatedResults: [{ url: OLD, timestamp: "2026-10-04T09:00:00.000Z", jobId: "job-old" }], activeResultIndex: 0 } }),
      ],
      edges: [{ id: "e1", source: "plan", sourceHandle: "edl", target: "cut", targetHandle: "edl" }],
    })
    mockTerminal([
      {
        id: "exec-new",
        triggerType: "manual",
        status: "completed",
        createdAt: "2026-10-04T10:00:00.000Z",
        completedAt: "2026-10-04T10:05:00.000Z",
        nodeStates: {
          plan: { status: "completed", startedAt: RAN_AT, completedAt: "2026-10-04T10:02:00.000Z", output: { json: NEW_PLAN } },
          cut: { status: "completed", startedAt: RAN_AT, completedAt: "2026-10-04T10:05:00.000Z", output: { videoUrl: NEW } },
        },
      },
    ])

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const byId = Object.fromEntries(
      getSyncedNodes().map((n) => [(n as { id: string }).id, (n as { data: Record<string, unknown> }).data]),
    )
    expect(byId.plan.generatedJson).toEqual(NEW_PLAN)
    expect(byId.cut.generatedVideoUrl).toBe(NEW)
    expect((byId.cut.generatedResults as Array<{ url: string }>)[0]!.url).toBe(NEW)
    expect(byId.plan.resultsRunId).toBe("exec-new")
    expect(byId.cut.resultsRunId).toBe("exec-new")
  })

  it("asks for the terminal statuses with room to skip single-node rows", async () => {
    setupSupabaseLoad({ id: "w1", name: "WF", nodes: [makeNode()], edges: [] })
    mockTerminal([])

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    // NB: a separate `status: "completed,failed"` call also fires here — that
    // one is reconcileCompletedSingleNodeJobs (per-node Run recovery), a
    // different feature. What matters is that the ORCHESTRATOR restore asks for
    // the full terminal set, and with limit>1 so it can skip merged single-node
    // rows.
    const restoreCall = mockListWorkflowExecutions.mock.calls.find(
      (c) => (c[1] as { status?: string } | undefined)?.status === TERMINAL_RESTORABLE_STATUSES,
    )
    expect(restoreCall).toBeDefined()
    const opts = restoreCall![1] as { limit?: number; source?: string }
    expect(opts.limit).toBeGreaterThan(1)
    expect(opts.source).toBe("editor")
  })

  /**
   * #1547 — both load-time lanes wrote four outputs under names nothing reads
   * (`generatedVocalUrl` for `vocalUrl`, …), and wrote a Combine Text's result
   * only where its HANDLE reads it, never where its card does. A run that
   * finished with the tab closed came back with those outputs invisible — and a
   * separation's `vocals` handle, finding no `vocalUrl`, fell back to the full mix.
   */
  describe("named side outputs come back under the names their readers use", () => {
    const sideOutputs = {
      sep: { status: "completed", startedAt: RAN_AT, output: { audioUrl: "https://cdn.test/mix.mp3", vocalUrl: "https://cdn.test/vocals.mp3", instrumentalUrl: "https://cdn.test/inst.mp3" } },
      // Suno Separate's other stems, its one-instrument takes and how it ran —
      // reopen after a finished server run keeps isolated/without and the stems.
      sepAll: {
        status: "completed",
        startedAt: RAN_AT,
        output: {
          audioUrl: "https://cdn.test/iso.mp3",
          backingVocalsUrl: "https://cdn.test/backing.mp3",
          drumsUrl: "https://cdn.test/drums.mp3",
          isolatedUrl: "https://cdn.test/iso.mp3",
          withoutUrl: "https://cdn.test/without.mp3",
          isolated2Url: "https://cdn.test/iso2.mp3",
          without2Url: "https://cdn.test/without2.mp3",
          separateType: "split_stem_advanced",
          stemName: "Bass",
          engineUsed: "suno",
        },
      },
      align: { status: "completed", startedAt: RAN_AT, output: { alignment: [{ word: "hi", start: 0, end: 1 }] } },
      combine: { status: "completed", startedAt: RAN_AT, output: { combinedText: "a b" } },
      split: { status: "completed", startedAt: RAN_AT, output: { splitResults: ["a", "b"] } },
    }
    const canvas = () =>
      setupSupabaseLoad({
        id: "w1",
        name: "WF",
        nodes: [
          makeNode({ id: "sep", type: "suno-separate", data: { label: "Sep" } }),
          // Holds a previous vocals run that fell back to Demucs: the new run's
          // patch must take those off, and leave the instrument setting alone.
          makeNode({
            id: "sepAll",
            type: "suno-separate",
            data: {
              label: "Sep all",
              stemName: "Piano",
              vocalUrl: "https://cdn.test/old-vocals.mp3",
              instrumentalUrl: "https://cdn.test/old-inst.mp3",
              otherUrl: "https://cdn.test/old-other.mp3",
              sunoRefused: true,
              fallbackReason: "catalog",
            },
          }),
          makeNode({ id: "align", type: "forced-alignment", data: { label: "Align" } }),
          makeNode({ id: "combine", type: "combine-text", data: { label: "Combine" } }),
          makeNode({ id: "split", type: "split-text", data: { label: "Split" } }),
        ],
        edges: [],
      })
    const loaded = async () => {
      const { result } = renderHook(() => useWorkflowPersistence("p1"))
      await act(async () => {
        await result.current.load("w1")
      })
      return Object.fromEntries(
        getSyncedNodes().map((n) => [(n as { id: string }).id, (n as { data: Record<string, unknown> }).data]),
      )
    }
    const expectReadable = (byId: Record<string, Record<string, unknown>>) => {
      expect(byId.sep.vocalUrl).toBe("https://cdn.test/vocals.mp3")
      expect(byId.sep.instrumentalUrl).toBe("https://cdn.test/inst.mp3")
      expect(byId.sepAll).toMatchObject({
        backingVocalsUrl: "https://cdn.test/backing.mp3",
        drumsUrl: "https://cdn.test/drums.mp3",
        isolatedUrl: "https://cdn.test/iso.mp3",
        withoutUrl: "https://cdn.test/without.mp3",
        isolated2Url: "https://cdn.test/iso2.mp3",
        without2Url: "https://cdn.test/without2.mp3",
        separateType: "split_stem_advanced",
        stemName: "Piano",
        engineUsed: "suno",
      })
      for (const stale of ["vocalUrl", "instrumentalUrl", "otherUrl", "sunoRefused", "fallbackReason"]) {
        expect(byId.sepAll[stale], `sepAll.${stale}`).toBeUndefined()
      }
      expect(byId.align.alignmentResults).toEqual([{ word: "hi", start: 0, end: 1 }])
      expect(byId.combine.combinedText).toBe("a b")
      expect(byId.combine.generatedText).toBe("a b")
      expect(byId.split.splitResults).toEqual(["a", "b"])
      // The old spellings are gone — nothing ever read them.
      for (const data of Object.values(byId)) {
        for (const stale of ["generatedVocalUrl", "generatedInstrumentalUrl", "generatedAlignment", "generatedSplitResults"]) {
          expect(stale in data, stale).toBe(false)
        }
      }
    }

    it("from a run that finished while the editor was closed", async () => {
      canvas()
      mockTerminal([{ id: "exec-1", triggerType: "manual", status: "completed", createdAt: new Date().toISOString(), nodeStates: sideOutputs }])
      expectReadable(await loaded())
    })

    it("from a run that is STILL going when the editor reopens (its finished nodes are painted right away)", async () => {
      canvas()
      mockListWorkflowExecutions.mockImplementation((_id: string, opts: { status?: string }) =>
        Promise.resolve({
          data:
            opts?.status === "pending,running,stopping"
              ? [{ id: "exec-1", triggerType: "manual", status: "running", createdAt: new Date().toISOString(), nodeStates: sideOutputs }]
              : [],
        }),
      )
      expectReadable(await loaded())
    })
  })

  /**
   * "Clear results" empties nodes on purpose, and an empty node is exactly what
   * this restore looks for. The stamp the clear leaves is the only thing that
   * tells the two apart; without it a reload quietly undoes the clear.
   */
  describe("a node emptied by Clear results", () => {
    const CLEARED_AT = "2026-09-20T10:00:00.000Z"
    const run = (completedAt: string | undefined, nodeStates: Record<string, unknown>) => ({
      id: "exec-1",
      triggerType: "manual",
      status: "completed",
      createdAt: "2026-09-20T08:00:00.000Z",
      startedAt: "2026-09-20T08:00:01.000Z",
      completedAt,
      nodeStates,
    })
    const loadedData = async () => {
      const { result } = renderHook(() => useWorkflowPersistence("p1"))
      await act(async () => {
        await result.current.load("w1")
      })
      return Object.fromEntries(
        getSyncedNodes().map((n) => [(n as { id: string }).id, (n as { data: Record<string, unknown> }).data]),
      )
    }
    const canvas = () =>
      setupSupabaseLoad({
        id: "w1",
        name: "WF",
        nodes: [
          makeNode({ id: "cleared", data: { label: "A", resultsClearedAt: CLEARED_AT } }),
          makeNode({ id: "untouched", data: { label: "B" } }),
        ],
        edges: [],
      })
    const bothCompleted = {
      cleared: { status: "completed", startedAt: RAN_AT, output: { imageUrl: "https://cdn.test/old-a.png" } },
      untouched: { status: "completed", startedAt: RAN_AT, output: { imageUrl: "https://cdn.test/old-b.png" } },
    }

    it("stays empty when the last run settled BEFORE the clear — the un-cleared node beside it is still restored", async () => {
      canvas()
      mockTerminal([run("2026-09-20T09:00:00+00:00", bothCompleted)])
      const byId = await loadedData()
      expect(byId.cleared.generatedImageUrl).toBeUndefined()
      expect(byId.cleared.generatedResults).toBeUndefined()
      expect(byId.untouched.generatedImageUrl).toBe("https://cdn.test/old-b.png")
    })

    it("is restored as always from a run that settled AFTER the clear (it ran while the editor was closed)", async () => {
      canvas()
      mockTerminal([run("2026-09-20T11:00:00+00:00", bothCompleted)])
      const byId = await loadedData()
      expect(byId.cleared.generatedImageUrl).toBe("https://cdn.test/old-a.png")
    })

    it("judges a run with no completion time by the newest time it does carry", async () => {
      canvas()
      // started 08:00:01, before the 10:00 clear
      mockTerminal([run(undefined, bothCompleted)])
      const byId = await loadedData()
      expect(byId.cleared.generatedImageUrl).toBeUndefined()
    })

    it("a run that carries no completion time but STARTED after the clear is still new work", async () => {
      canvas()
      mockTerminal([{ ...run(undefined, bothCompleted), createdAt: "2026-09-20T11:00:00.000Z", startedAt: "2026-09-20T11:00:01.000Z" }])
      const byId = await loadedData()
      expect(byId.cleared.generatedImageUrl).toBe("https://cdn.test/old-a.png")
    })

    it("executionSettledAt is the newest server time the execution carries", () => {
      expect(executionSettledAt({ completedAt: "c", startedAt: "s", createdAt: "k" })).toBe("c")
      expect(executionSettledAt({ completedAt: null, startedAt: "s", createdAt: "k" })).toBe("s")
      expect(executionSettledAt({ createdAt: "k" })).toBe("k")
      expect(executionSettledAt({})).toBeUndefined()
    })

    it("holds on the OTHER restore site too — an 'active' execution that had already finished by load time", async () => {
      canvas()
      mockListWorkflowExecutions.mockImplementation((_id: string, opts: { status?: string }) =>
        Promise.resolve({
          data: opts?.status === "pending,running,stopping" ? [run("2026-09-20T09:00:00+00:00", bothCompleted)] : [],
        }),
      )
      const byId = await loadedData()
      expect(byId.cleared.generatedImageUrl).toBeUndefined()
      expect(byId.untouched.generatedImageUrl).toBe("https://cdn.test/old-b.png")
    })

    it("…and that site, too, still restores a run that settled after the clear", async () => {
      canvas()
      mockListWorkflowExecutions.mockImplementation((_id: string, opts: { status?: string }) =>
        Promise.resolve({
          data: opts?.status === "pending,running,stopping" ? [run("2026-09-20T11:00:00+00:00", bothCompleted)] : [],
        }),
      )
      const byId = await loadedData()
      expect(byId.cleared.generatedImageUrl).toBe("https://cdn.test/old-a.png")
    })
  })

  /**
   * The per-node Run recovery must ask for FAILED jobs too — a refused 3D-scene
   * run retains the revision it published, and this listing is the only thing
   * that can find it after a reload. Pinned here because it is one query
   * parameter in a fire-and-forget call: dropping it back to "completed" breaks
   * the whole retained-draft lane silently, with every unit test still green.
   */
  it("asks the per-node recovery for completed AND failed jobs", async () => {
    setupSupabaseLoad({ id: "w1", name: "WF", nodes: [makeNode()], edges: [] })
    mockTerminal([])

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const recoveryCall = mockListWorkflowExecutions.mock.calls.find(
      (c) => (c[1] as { status?: string } | undefined)?.status === "completed,failed",
    )
    expect(recoveryCall).toBeDefined()
    expect((recoveryCall![1] as { source?: string }).source).toBe("editor")
  })
})

// ===========================================================================
// Character-node re-hydration on load (stale studio assets)
//
// Character assets (expressions, poses, wardrobe, …) are added in the Character
// Studio AFTER a node is placed, so a saved workflow holds a stale snapshot.
// load() must refresh each placed character node from its live DB row, else
// studio-added assets never appear in the node / reference picker / @ list.
// ===========================================================================

describe("useWorkflowPersistence — character node re-hydration on load", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetBatchJobStatus.mockResolvedValue([])
    mockListWorkflowExecutions.mockResolvedValue({ data: [] })
    mockGetCharacter.mockResolvedValue({ id: "char-A", name: "Kira", expressions: [], poses: [], pendingJobs: [] })
  })

  it("fetches the live DB row for each placed character node (and only those)", async () => {
    setupSupabaseLoad({
      id: "w1",
      name: "WF",
      nodes: [
        makeNode({ id: "c1", type: "character", data: { characterDbId: "char-A", executionStatus: "idle" } }),
        makeNode({ id: "t1", type: "text-prompt", data: { executionStatus: "idle" } }),
      ],
      edges: [],
    })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    // The character node's live row is fetched so studio-added assets refresh…
    expect(mockGetCharacter).toHaveBeenCalledWith("char-A")
    // …and non-character (and dbId-less) nodes don't trigger a character fetch.
    expect(mockGetCharacter).toHaveBeenCalledTimes(1)
  })

  it("does not fetch when a character node has no characterDbId (never saved to library)", async () => {
    setupSupabaseLoad({
      id: "w1",
      name: "WF",
      nodes: [makeNode({ id: "c1", type: "character", data: { executionStatus: "idle" } })],
      edges: [],
    })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    expect(mockGetCharacter).not.toHaveBeenCalled()
  })
})


describe("Scene3D workflow reload", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetBatchJobStatus.mockResolvedValue([])
  })

  it.each(["running", "completed"])("restores scene revisions from a %s DAG without replacing a manual edit", async (status) => {
    const incoming = makePlan({ revisionId: REV_B })
    const manual = makePlan()
    const recorded = [{ revisionId: REV_B, scenePlan: incoming, source: "generate", createdAt: "2026-09-07T00:00:00Z" }]
    setupSupabaseLoad({ id: "w1", name: "WF", edges: [], nodes: [
      makeNode({ id: "fresh", type: "generate-3d-scene", data: { label: "Fresh", executionStatus: "completed" } }),
      makeNode({ id: "manual", type: "edit-3d-scene", data: { label: "Manual", scenePlan: manual } }),
      makeNode({ id: "recorded", type: "generate-3d-scene", data: { label: "Recorded", scenePlan: manual, sceneHistory: recorded } }),
    ] })
    const run = { id: "exec", triggerType: "manual", status, nodeStates: Object.fromEntries(
      ["fresh", "manual", "recorded"].map(id => [id, { status: "completed", startedAt: RAN_AT, output: { plan: incoming, changeSummary: "Updated scene" } }]),
    ) }
    mockListWorkflowExecutions.mockImplementation((_id: string, opts: { status?: string }) => Promise.resolve({
      data: (opts.status === "pending,running,stopping") === (status === "running") ? [run] : [],
    }))
    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => { await result.current.load("w1") })
    const byId = Object.fromEntries(getSyncedNodes().map(n => {
      const node = n as { id: string; data: Record<string, unknown> }; return [node.id, node.data]
    }))
    expect(byId.fresh.scenePlan).toEqual(incoming)
    expect(byId.fresh.sceneHistory).toEqual([expect.objectContaining({ revisionId: REV_B, source: "generate" })])
    expect(byId.manual.scenePlan).toEqual(manual)
    expect(byId.manual.scenePendingPlan).toEqual(incoming)
    expect(byId.manual.sceneHistory).toEqual([expect.objectContaining({ revisionId: REV_B, source: "edit" })])
    expect(byId.recorded.scenePlan).toEqual(manual)
    expect(byId.recorded.sceneHistory).toEqual(recorded)
    expect(byId.recorded.scenePendingPlan).toBeUndefined()
    expect(manual.revisionId).toBe(REV_A)
  })
})

describe("applyCompletedExecutionResults — Video Overlay run facts", () => {
  it("a run that finished while the editor was closed lands its warnings, canvas and length on the node and the result", () => {
    const skipped = { layer: 1, slot: 2, code: "skipped", detail: "starts at 9 s, after the video ends (5.00 s)" }
    const nodes = [{ id: "vo", type: "video-overlay", position: { x: 0, y: 0 }, data: { label: "Video Overlay" } }] as unknown as Parameters<typeof applyCompletedExecutionResults>[0]
    const [out] = applyCompletedExecutionResults(
      nodes,
      { vo: { status: "completed", startedAt: RAN_AT, output: { videoUrl: "https://cdn/o.mp4", warnings: [skipped], width: 1080, height: 1920, durationSec: 5 } } },
      null,
    )
    const data = out!.data as Record<string, unknown>
    expect(data).toMatchObject({ generatedVideoUrl: "https://cdn/o.mp4", warnings: [skipped], width: 1080, height: 1920, durationSec: 5 })
    expect((data.generatedResults as Array<Record<string, unknown>>)[0]).toMatchObject({ url: "https://cdn/o.mp4", warnings: [skipped] })
  })

  it("stamps the freshness key a backend run carried on the node and the result", () => {
    const nodes = [{ id: "vo", type: "video-overlay", position: { x: 0, y: 0 }, data: { label: "Video Overlay" } }] as unknown as Parameters<typeof applyCompletedExecutionResults>[0]
    const [out] = applyCompletedExecutionResults(nodes, { vo: { status: "completed", startedAt: RAN_AT, output: { videoUrl: "https://cdn/k.mp4", resultCompositionKey: "K1" } } }, null)
    const data = out!.data as Record<string, unknown>
    expect(data.resultCompositionKey).toBe("K1")
    expect((data.generatedResults as Array<Record<string, unknown>>)[0]).toMatchObject({ url: "https://cdn/k.mp4", resultCompositionKey: "K1" })
  })
})

// A list fan-out's rows are separate compositions (one per list item): each row
// carries the key of the composition that produced it (row-aligned with
// listResults), never the node's.
describe("Video Overlay list fan-out rows — each row's own freshness key (both load-time lanes)", () => {
  const nodes = () => [{ id: "vo", type: "video-overlay", position: { x: 0, y: 0 }, data: { label: "Video Overlay" } }] as unknown as Parameters<typeof applyCompletedExecutionResults>[0]
  const state = {
    status: "completed" as const,
    startedAt: RAN_AT,
    output: {
      videoUrl: "https://cdn/a.mp4",
      resultCompositionKey: "KA",
      listResults: ["https://cdn/a.mp4", "", "https://cdn/c.mp4"],
      listResultCompositionKeys: ["KA", "", "KC"],
    },
  }
  const rowKeys = (data: Record<string, unknown>) =>
    Object.fromEntries((data.generatedResults as Array<Record<string, unknown>>).map((r) => [r.url, r.resultCompositionKey]))

  it("applyCompletedExecutionResults (a run that finished while the editor was closed)", () => {
    const [out] = applyCompletedExecutionResults(nodes(), { vo: state }, null)
    expect(rowKeys(out!.data as Record<string, unknown>)).toEqual({ "https://cdn/a.mp4": "KA", "https://cdn/c.mp4": "KC" })
  })

  it("applyBackendExecutionState (a reload while the run is still active)", () => {
    const [out] = applyBackendExecutionState(nodes(), { vo: state })
    expect(rowKeys(out!.data as Record<string, unknown>)).toEqual({ "https://cdn/a.mp4": "KA", "https://cdn/c.mp4": "KC" })
  })
})


// A single-node Run whose job finished while the tab was closed lands through
// syncNodeResultsFromDB's completed branch FIRST — once it has a result,
// reconcile skips the node — so that branch must carry the job's run facts
// (the freshness key the REST job echoes, warnings, canvas) like every other lane.
describe("syncNodeResultsFromDB — a Video Overlay single-node Run that finished while the tab was closed", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  const skipped = { layer: 1, slot: 2, code: "skipped", detail: "starts after the video ends" }
  const completedJob = {
    id: VALID_UUID,
    status: "completed",
    output_data: { videoUrl: "https://cdn/vo.mp4", resultCompositionKey: "K1", warnings: [skipped], width: 1080, height: 1920, durationSec: 5 },
    error_message: null,
  }

  async function loadWith(generatedResults: Record<string, unknown>[]) {
    const nodes = [
      makeNode({
        id: "vo",
        type: "video-overlay",
        data: { label: "Video Overlay", executionStatus: "running", currentJobId: VALID_UUID, generatedResults },
      }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([completedJob])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })
    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })
    return getSyncedNodes()[0].data as Record<string, unknown>
  }

  it("prepends a fresh result stamped with the key the job carried", async () => {
    const data = await loadWith([])
    const results = data.generatedResults as Array<Record<string, unknown>>
    expect(results[0]).toMatchObject({ url: "https://cdn/vo.mp4", jobId: VALID_UUID })
    expect(videoOverlayResultFresh("K1", results[0])).toBe(true)
    expect(data).toMatchObject({ resultCompositionKey: "K1", warnings: [skipped], width: 1080, height: 1920, durationSec: 5 })
  })

  it("stamps the key on the job's existing url-less row when it fills the url", async () => {
    const data = await loadWith([{ url: "", timestamp: "2026-01-01", jobId: VALID_UUID }])
    const results = data.generatedResults as Array<Record<string, unknown>>
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({ url: "https://cdn/vo.mp4", warnings: [skipped] })
    expect(videoOverlayResultFresh("K1", results[0])).toBe(true)
  })
})

// Content Recipe / Content Ideas on both load-time lanes: the live run's own
// mapping (lib/content-run-output.ts) — the briefs on ideaBriefs, never on
// __listResults (which would clone the node) or generatedResults.
describe("Content Recipe / Content Ideas — both load-time lanes", () => {
  const ideasNode = () => [{ id: "ideas", type: "content-ideas", position: { x: 0, y: 0 }, data: { label: "Content Ideas" } }] as unknown as Parameters<typeof applyCompletedExecutionResults>[0]
  const state = {
    status: "completed" as const,
    startedAt: RAN_AT,
    output: { json: [{ title: "one" }], text: "CONTENT IDEAS (1)", listResults: ["IDEA 1 of 1: one"] },
  }

  it("applyCompletedExecutionResults (a run that finished while the editor was closed)", () => {
    const [out] = applyCompletedExecutionResults(ideasNode(), { ideas: state }, null)
    const data = out!.data as Record<string, unknown>
    expect(data).toMatchObject({ executionStatus: "completed", generatedJson: [{ title: "one" }], ideaBriefs: ["IDEA 1 of 1: one"], generatedText: "CONTENT IDEAS (1)" })
    expect(data.__listResults).toBeUndefined()
    expect(data.generatedResults).toBeUndefined()
  })

  it("applyCompletedExecutionResults leaves a node that already holds a result alone", () => {
    const nodes = [{ id: "ideas", type: "content-ideas", position: { x: 0, y: 0 }, data: { label: "Content Ideas", generatedText: "mine" } }] as unknown as Parameters<typeof applyCompletedExecutionResults>[0]
    const [out] = applyCompletedExecutionResults(nodes, { ideas: state }, null)
    expect((out!.data as Record<string, unknown>).generatedText).toBe("mine")
  })

  it("applyBackendExecutionState (a reload while the run is still active)", () => {
    const [out] = applyBackendExecutionState(ideasNode(), { ideas: state })
    const data = out!.data as Record<string, unknown>
    expect(data.ideaBriefs).toEqual(["IDEA 1 of 1: one"])
    expect(data.__listResults).toBeUndefined()
  })

  it("a recipe lands as its object and its text", () => {
    const nodes = [{ id: "recipe", type: "content-recipe", position: { x: 0, y: 0 }, data: { label: "Content Recipe" } }] as unknown as Parameters<typeof applyCompletedExecutionResults>[0]
    const [out] = applyCompletedExecutionResults(nodes, { recipe: { status: "completed", startedAt: RAN_AT, output: { json: { version: 1 }, text: "CONTENT RECIPE: t" } } }, null)
    expect(out!.data).toMatchObject({ generatedJson: { version: 1 }, generatedText: "CONTENT RECIPE: t" })
  })
})

// ---------------------------------------------------------------------------
// T76 — the canvas load for a reader who is not the owner.
//
// A studio production keeps its owner's working state in the row: an empty
// media slot and a run in flight on each scene and drafts in the bin
// (`settings.studio`), a finished take's voice plan on the canvas node's result
// rows. A `view` reader may not hold any of it (T11 / T21 / T42). The stored
// row reaches the browser only for its owner; anyone else's canvas loads the
// server's answer — which strips for `view` and not for `edit`.
// ---------------------------------------------------------------------------

describe("useWorkflowPersistence — load, by who is reading (T76)", () => {
  const OWNER = "owner-1"

  /** The owner's stored row, as the table holds it. */
  function storedProduction(): Record<string, unknown> {
    return {
      id: "w1",
      name: "A production",
      user_id: OWNER,
      updated_at: "2026-10-01T00:00:00Z",
      version: 4,
      edges: [],
      nodes: [makeNode({
        id: "clip-1",
        type: "generate-video",
        data: { label: "Clip", executionStatus: "completed", generatedResults: [{ url: "https://cdn/take.mp4", revoiceTo: { voiceId: "owner-voice" }, voiceMode: "recast" }] },
      })],
      settings: {
        studio: {
          shots: [{ id: "s1", stillSlots: [{ id: "slot-1", prompt: "unsent words" }], pendingClips: [{ jobId: "job-1" }] }],
          trash: [{ id: "t1", kind: "slot", deletedAt: "2026-10-01T00:00:00Z" }],
        },
      },
    }
  }

  /** `GET /v1/workflows/:id` exactly as the route answers: the platform's own
   *  strip for `view`, the stored row for `edit` and `own`. */
  function serverAnswer(row: Record<string, unknown>, access: "view" | "edit" | "own") {
    const shown = access === "view" ? stripStudioDraftWorkflow(row) : row
    return {
      id: shown.id, projectId: "p1", userId: shown.user_id, folderId: null, name: shown.name,
      version: shown.version, nodes: shown.nodes, edges: shown.edges, settings: shown.settings,
      createdAt: "2026-09-01T00:00:00Z", updatedAt: shown.updated_at, access,
    }
  }

  function loadedTake(): Record<string, unknown> {
    const node = getSyncedNodes().find((n) => (n as { id: string }).id === "clip-1") as { data: { generatedResults: Record<string, unknown>[] } }
    return node.data.generatedResults[0]!
  }

  /** Every `isReadOnly` the load wrote to the store. */
  function readOnlyWrites(): unknown[] {
    return vi.mocked(useWorkflowStore.setState).mock.calls
      .map(([patch]) => (patch as { isReadOnly?: unknown }).isReadOnly)
      .filter((v) => v !== undefined)
  }

  beforeEach(() => {
    vi.clearAllMocks()
    returned.length = 0
    mockGetBatchJobStatus.mockResolvedValue([])
    mockListWorkflowExecutions.mockResolvedValue({ data: [] })
  })

  async function loadAs(row: Record<string, unknown>, server?: ReturnType<typeof serverAnswer> | null) {
    setupSupabaseLoad(row)
    mockGetWorkflowDocument.mockResolvedValue(server ?? null)
    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    let out: { success: boolean; error?: string } | undefined
    await act(async () => {
      out = await result.current.load("w1")
    })
    return out!
  }

  it("a `view` reader's canvas loads the server's projection — and the stored row never reaches the browser", async () => {
    const stored = storedProduction()
    const out = await loadAs(stored, serverAnswer(stored, "view"))

    expect(out.success).toBe(true)
    // The table was asked only for the caller's OWN row, and handed back nothing.
    expect(returned).toEqual([])
    expect(mockGetWorkflowDocument).toHaveBeenCalledWith("w1")
    // The take is on the canvas, its owner's voice plan is not.
    const take = loadedTake()
    expect(take.url).toBe("https://cdn/take.mp4")
    expect("revoiceTo" in take).toBe(false)
    expect("voiceMode" in take).toBe(false)
    expect(readOnlyWrites()).toEqual([true])
  })

  it("the owner's canvas loads the stored row, drafts and voice plan included, without asking the server", async () => {
    const out = await loadAs({ ...storedProduction(), user_id: "u1" })

    expect(out.success).toBe(true)
    expect(mockGetWorkflowDocument).not.toHaveBeenCalled()
    expect(returned).toHaveLength(1)
    const row = returned[0] as { settings: { studio: { shots: Record<string, unknown>[] } } }
    expect(row.settings.studio.shots[0]!.stillSlots).toEqual([{ id: "slot-1", prompt: "unsent words" }])
    expect(loadedTake().revoiceTo).toEqual({ voiceId: "owner-voice" })
  })

  it("an `edit` collaborator's canvas loads the stored row through the server — they save it back whole", async () => {
    const stored = storedProduction()
    const out = await loadAs(stored, serverAnswer(stored, "edit"))

    expect(out.success).toBe(true)
    expect(returned).toEqual([])
    expect(loadedTake().revoiceTo).toEqual({ voiceId: "owner-voice" })
    expect(loadedTake().voiceMode).toBe("recast")
  })

  it("`view` freezes the canvas from the load itself; `edit` on an ordinary workflow does not", async () => {
    const ordinary = { ...storedProduction(), settings: {} }
    await loadAs(ordinary, serverAnswer(ordinary, "view"))
    expect(readOnlyWrites()).toEqual([true])

    vi.mocked(useWorkflowStore.setState).mockClear()
    await loadAs(ordinary, serverAnswer(ordinary, "edit"))
    expect(readOnlyWrites()).toEqual([false])
  })

  it("a workflow the caller cannot reach fails the load", async () => {
    const out = await loadAs(storedProduction(), null)
    expect(out).toEqual({ success: false, error: "Workflow not found" })
    expect(returned).toEqual([])
  })

  // T86: the canvas hears about writes made elsewhere by the access its load
  // answered — `own` / `edit` subscribe to the row's broadcasts, anything else
  // polls and re-reads through the server (use-workflow-realtime-sync.ts).

  /** Every `loadedAccess` the load wrote to the store. */
  function accessWrites(): unknown[] {
    return vi.mocked(useWorkflowStore.setState).mock.calls
      .map(([patch]) => (patch as { loadedAccess?: unknown }).loadedAccess)
      .filter((v) => v !== undefined)
  }

  it("records the access the load answered, keyed by the workflow it answered for", async () => {
    const stored = storedProduction()
    await loadAs(stored, serverAnswer(stored, "view"))
    expect(accessWrites()).toEqual([{ workflowId: "w1", access: "view" }])

    vi.mocked(useWorkflowStore.setState).mockClear()
    await loadAs(stored, serverAnswer(stored, "edit"))
    expect(accessWrites()).toEqual([{ workflowId: "w1", access: "edit" }])

    vi.mocked(useWorkflowStore.setState).mockClear()
    await loadAs({ ...stored, user_id: "u1" })
    expect(accessWrites()).toEqual([{ workflowId: "w1", access: "own" }])
  })

  it("a failed load records no access, so the canvas stays unknown — and fails closed", async () => {
    await loadAs(storedProduction(), null)
    expect(accessWrites()).toEqual([])

    vi.mocked(useWorkflowStore.setState).mockClear()
    mockSupabaseFrom.mockReturnValue({ select: () => rowQuery(null, { message: "boom" }) })
    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    let out: { success: boolean } | undefined
    await act(async () => {
      out = await result.current.load("w1")
    })
    expect(out?.success).toBe(false)
    expect(accessWrites()).toEqual([])
  })
})

// Apply EDL renders ONE cut. A render that finished while the editor was closed
// (or is restored mid-run) lands audio on a node still holding an earlier VIDEO
// render's URL — rendered as video, then Output switched to audio. Every load
// lane must clear it: both engines read the node as video whenever
// generatedVideoUrl is set (lib/apply-edl-cut.ts), so a stale one hands the old
// video downstream on the server and routes the new audio as video on the canvas.
describe("Apply EDL — every load lane leaves the node holding one cut", () => {
  const OLD_VIDEO = "https://media.test/take-0.mp4"
  const NEW_AUDIO = "https://media.test/take-1.m4a"
  const applyEdlNode = (extra: Record<string, unknown> = {}) => [{
    id: "cut",
    type: "apply-edl",
    position: { x: 0, y: 0 },
    data: {
      label: "Apply Cut",
      output: "audio",
      executionStatus: "running",
      generatedResults: [{ url: OLD_VIDEO, timestamp: "2026-10-04T10:00:00.000Z", jobId: "job-take-0" }],
      activeResultIndex: 0,
      generatedVideoUrl: OLD_VIDEO,
      ...extra,
    },
  }] as unknown as Parameters<typeof applyCompletedExecutionResults>[0]
  const audioRun = { cut: { status: "completed" as const, startedAt: RAN_AT, output: { audioUrl: NEW_AUDIO } } }

  it("applyCompletedExecutionResults (a run that finished while the editor was closed)", () => {
    const [out] = applyCompletedExecutionResults(applyEdlNode(), audioRun, null)
    const data = out!.data as Record<string, unknown>
    expect(data.generatedAudioUrl).toBe(NEW_AUDIO)
    expect(data.generatedVideoUrl).toBeUndefined()
  })

  it("applyBackendExecutionState (a reload while the run is still active)", () => {
    const [out] = applyBackendExecutionState(applyEdlNode(), audioRun)
    const data = out!.data as Record<string, unknown>
    expect(data.generatedAudioUrl).toBe(NEW_AUDIO)
    expect(data.generatedVideoUrl).toBeUndefined()
  })

  it("syncNodeResultsFromDB (a single-node job that finished while the editor was closed)", async () => {
    mockGetBatchJobStatus.mockResolvedValue([
      { id: VALID_UUID, status: "completed", output_data: { audioUrl: NEW_AUDIO }, error_message: null },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes: applyEdlNode({ currentJobId: VALID_UUID }), edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const data = getSyncedNodes()[0].data as Record<string, unknown>
    expect(data.executionStatus).toBe("completed")
    expect(data.generatedAudioUrl).toBe(NEW_AUDIO)
    expect(data.generatedVideoUrl).toBeUndefined()
  })
})

// …and the Transcript output moves with the cut. Every load lane lands the
// render's own Transcript on the node AND on its take (so a later pick restores
// it with no job read — the `exec-…` ids two of these lanes stamp can never be
// read back), or CLEARS the node's when the render was cut with none: what it
// held is an earlier take's, timed to an earlier cut.
describe("Apply EDL — every load lane lands the render's own Transcript", () => {
  const OLD_VIDEO = "https://media.test/take-0.mp4"
  const NEW_VIDEO = "https://media.test/take-1.mp4"
  const EARLIER = { version: 1, words: [{ text: "back", startMs: 1310, endMs: 1650 }] }
  const LANDED = { version: 1, words: [{ text: "back", startMs: 420, endMs: 760 }] }
  const applyEdlNode = (extra: Record<string, unknown> = {}) => [{
    id: "cut",
    type: "apply-edl",
    position: { x: 0, y: 0 },
    data: {
      label: "Apply Cut",
      output: "video",
      executionStatus: "running",
      generatedResults: [{ url: OLD_VIDEO, timestamp: "2026-10-04T10:00:00.000Z", jobId: "job-take-0", generatedJson: EARLIER }],
      activeResultIndex: 0,
      generatedVideoUrl: OLD_VIDEO,
      generatedJson: EARLIER,
      ...extra,
    },
  }] as unknown as Parameters<typeof applyCompletedExecutionResults>[0]
  const run = (json?: unknown) => ({ cut: { status: "completed" as const, startedAt: RAN_AT, output: { videoUrl: NEW_VIDEO, ...(json ? { json } : {}) } } })
  const landedTake = (data: Record<string, unknown>) => (data.generatedResults as Array<Record<string, unknown>>)[0]

  const lanes = [
    // This lane fills only a node still missing the run's medium (one a canvas
    // run start cleared), so the earlier take's URL is gone; its Transcript is not.
    ["applyCompletedExecutionResults (a run that finished while the editor was closed)", (states: ReturnType<typeof run>) => applyCompletedExecutionResults(applyEdlNode({ generatedVideoUrl: undefined }), states, null)],
    ["applyBackendExecutionState (a reload while the run is still active)", (states: ReturnType<typeof run>) => applyBackendExecutionState(applyEdlNode(), states)],
  ] as const

  for (const [lane, apply] of lanes) {
    it(`${lane}: a render cut with a transcript`, () => {
      const data = apply(run(LANDED))[0]!.data as Record<string, unknown>
      expect(data.generatedVideoUrl).toBe(NEW_VIDEO)
      expect(data.generatedJson).toEqual(LANDED)
      expect(landedTake(data).url).toBe(NEW_VIDEO)
      expect(landedTake(data).generatedJson).toEqual(LANDED)
    })

    it(`${lane}: a render cut with NO transcript clears the earlier take's`, () => {
      const data = apply(run())[0]!.data as Record<string, unknown>
      expect(data.generatedVideoUrl).toBe(NEW_VIDEO)
      expect(data).toHaveProperty("generatedJson", undefined)
      expect(landedTake(data)).toHaveProperty("generatedJson", undefined)
    })
  }

  const loadWithJobOutput = async (outputData: Record<string, unknown>) => {
    mockGetBatchJobStatus.mockResolvedValue([
      { id: VALID_UUID, status: "completed", output_data: outputData, error_message: null },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes: applyEdlNode({ currentJobId: VALID_UUID }), edges: [], settings: {} })
    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })
    const data = getSyncedNodes()[0].data as Record<string, unknown>
    expect(data.executionStatus).toBe("completed")
    expect(data.generatedVideoUrl).toBe(NEW_VIDEO)
    expect(landedTake(data).url).toBe(NEW_VIDEO)
    return data
  }

  it("syncNodeResultsFromDB (a single-node job that finished while the editor was closed): a render cut with a transcript", async () => {
    const data = await loadWithJobOutput({ videoUrl: NEW_VIDEO, json: LANDED })
    expect(data.generatedJson).toEqual(LANDED)
    expect(landedTake(data).generatedJson).toEqual(LANDED)
  })

  it("syncNodeResultsFromDB: a render cut with NO transcript clears the earlier take's", async () => {
    const data = await loadWithJobOutput({ videoUrl: NEW_VIDEO })
    expect(data).toHaveProperty("generatedJson", undefined)
    expect(landedTake(data)).toHaveProperty("generatedJson", undefined)
  })
})

// A scraper finished by a SERVER run (Execute workflow, Run from here, a
// schedule, an app) used to come back with only its featured image — the card
// stayed "Not run yet" while every node after it had run on its posts. Both
// load lanes now put the single-node Run's own patch on it, once per job.
describe("Scrapers — both load-time lanes paint the posts, not the featured image", () => {
  const POSTS = [{ postId: "p1", caption: "hi", images: ["https://cdn/i.jpg"], videos: [], videoPreviews: [] }]
  const state = {
    status: "completed" as const,
    jobId: "job-ig-1",
    output: { json: POSTS, text: "hi", imageUrl: "https://cdn/i.jpg" },
  }
  const igNode = (data: Record<string, unknown> = {}) =>
    [{ id: "ig", type: "instagram-scrape", position: { x: 0, y: 0 }, data: { label: "Instagram", mode: "post", ...data } }] as unknown as Parameters<typeof applyCompletedExecutionResults>[0]

  it("applyCompletedExecutionResults (a run that finished while the editor was closed)", () => {
    const [out] = applyCompletedExecutionResults(igNode(), { ig: state }, "2026-10-04T21:35:46.000Z")
    const data = out!.data as Record<string, unknown>
    expect(data).toMatchObject({ executionStatus: "completed", generatedJson: POSTS, lastRunOutcome: "success", lastRunCount: 1, featuredIndex: 0, lastAppliedJobId: "job-ig-1" })
    expect(data.generatedResults).toBeUndefined()
    expect(data.generatedImageUrl).toBeUndefined()
  })

  it("repairs a node an older build marked completed with only its featured image", () => {
    const stale = igNode({ executionStatus: "completed", generatedImageUrl: "https://cdn/i.jpg", generatedResults: [{ url: "https://cdn/i.jpg" }] })
    const [out] = applyCompletedExecutionResults(stale, { ig: state }, "2026-10-04T21:35:46.000Z")
    expect((out!.data as Record<string, unknown>).generatedJson).toEqual(POSTS)
  })

  it("applies once per job — a reload after the patch leaves the user's featured post alone", () => {
    const nodes = igNode({ generatedJson: POSTS, lastAppliedJobId: "job-ig-1", featuredIndex: 3 })
    const [out] = applyCompletedExecutionResults(nodes, { ig: state }, "2026-10-04T21:35:46.000Z")
    expect(out).toBe(nodes[0])
  })

  it("keeps a newer run of the node from the editor (started after this execution ended)", () => {
    const newer = Date.parse("2026-10-04T22:00:00.000Z")
    const nodes = igNode({ generatedJson: [{ postId: "mine" }], lastRunOutcome: "success", lastRunStartedAt: newer, lastRunAt: newer + 5_000 })
    const [out] = applyCompletedExecutionResults(nodes, { ig: state }, "2026-10-04T21:35:46.000Z")
    expect(out).toBe(nodes[0])
  })

  it("applyBackendExecutionState (a reload while the run is still active)", () => {
    const [out] = applyBackendExecutionState(igNode(), { ig: state })
    const data = out!.data as Record<string, unknown>
    expect(data).toMatchObject({ generatedJson: POSTS, lastRunOutcome: "success", lastAppliedJobId: "job-ig-1" })
    expect(data.generatedResults).toBeUndefined()
  })

  it("applyBackendExecutionState leaves the featured post alone once the job is on the node", () => {
    const nodes = igNode({ generatedJson: POSTS, lastAppliedJobId: "job-ig-1", featuredIndex: 3, viewFormat: "square" })
    const [out] = applyBackendExecutionState(nodes, { ig: state })
    expect(out!.data).toMatchObject({ featuredIndex: 3, viewFormat: "square", lastAppliedJobId: "job-ig-1" })
    expect((out!.data as Record<string, unknown>).generatedResults).toBeUndefined()
  })

  // A Run from here / Run selected outside the scraper, or a skipped scraper:
  // the server passes its SAVED posts through with no job. A fresh-run patch
  // there would reset the post the person picked, and the next partial run
  // would hand post #1 downstream instead of theirs.
  it("a passed-through scraper (saved data, no job) keeps the picked post in both lanes", () => {
    const passThrough = { status: "completed" as const, output: { json: POSTS, text: "hi", imageUrl: "https://cdn/i.jpg" } }
    const picked = igNode({ generatedJson: POSTS, featuredIndex: 3, viewFormat: "square", lastAppliedJobId: "job-single" })
    const [done] = applyCompletedExecutionResults(picked, { ig: passThrough }, "2026-10-04T21:35:46.000Z")
    expect(done).toBe(picked[0])
    const [active] = applyBackendExecutionState(picked, { ig: passThrough })
    expect(active!.data).toMatchObject({ featuredIndex: 3, viewFormat: "square", lastAppliedJobId: "job-single" })
    expect((active!.data as Record<string, unknown>).generatedResults).toBeUndefined()
  })

  it("an empty result records the outcome and keeps the posts the node already had", () => {
    const [out] = applyCompletedExecutionResults(igNode({ generatedJson: POSTS }), { ig: { ...state, output: { json: [] } } }, "2026-10-04T21:35:46.000Z")
    expect(out!.data).toMatchObject({ lastRunOutcome: "empty", lastRunCount: 0, generatedJson: POSTS, lastAppliedJobId: "job-ig-1" })
  })

  it("with no end time it fills only an empty node", () => {
    const full = igNode({ generatedJson: [{ postId: "mine" }] })
    const [kept] = applyCompletedExecutionResults(full, { ig: state }, null)
    expect(kept).toBe(full[0])
    const [filled] = applyCompletedExecutionResults(igNode(), { ig: state }, null)
    expect((filled!.data as Record<string, unknown>).generatedJson).toEqual(POSTS)
  })

  it("a fresh server result never reads as \"Inputs changed\" after an earlier single-node run on other targets", () => {
    const earlier = igNode({ targets: "https://www.instagram.com/p/New1/", lastRunFingerprint: "[\"post\",[\"https://www.instagram.com/p/Old1/\"]]" })
    const [out] = applyCompletedExecutionResults(earlier, { ig: state }, "2026-10-04T21:35:46.000Z")
    const ig = nodeOf(out, "instagram-scrape")
    if (!ig) throw new Error("no Instagram Scrape node")
    expect(deriveInstagramScrapeCardState(ig.data)).toMatchObject({ kind: "success", stale: false })
  })

  it("clears the media fields an older build wrote as the scraper's result", () => {
    const stale = igNode({ generatedImageUrl: "https://cdn/i.jpg", generatedResults: [{ url: "https://cdn/i.jpg" }], generatedText: "hi", activeResultIndex: 0 })
    const [out] = applyCompletedExecutionResults(stale, { ig: state }, "2026-10-04T21:35:46.000Z")
    const data = out!.data as Record<string, unknown>
    expect(data.generatedResults).toBeUndefined()
    expect(data.generatedImageUrl).toBeUndefined()
    expect(data.generatedText).toBeUndefined()
  })

  it("covers Meta Ads and Web Scrape the same way", () => {
    const ads = [{ adId: "a1" }]
    const metaNodes = [{ id: "meta", type: "meta-ads-scrape", position: { x: 0, y: 0 }, data: { label: "Meta Ads" } }] as unknown as Parameters<typeof applyCompletedExecutionResults>[0]
    const [meta] = applyCompletedExecutionResults(metaNodes, { meta: { status: "completed", jobId: "job-m", output: { json: ads } } }, null)
    expect(meta!.data).toMatchObject({ generatedJson: ads, lastRunOutcome: "success", lastAppliedJobId: "job-m" })
    const webNodes = [{ id: "web", type: "web-scrape", position: { x: 0, y: 0 }, data: { label: "Web Scrape" } }] as unknown as Parameters<typeof applyCompletedExecutionResults>[0]
    const [web] = applyCompletedExecutionResults(webNodes, { web: { status: "completed", jobId: "job-w", output: { json: [{ title: "t" }] } } }, null)
    expect(web!.data).toMatchObject({ generatedJson: [{ title: "t" }], lastAppliedJobId: "job-w" })
  })
})

// Decided 2026-10-05: an Edit Plan's review survives the SAME plan landing again
// (a reopen while the run is live, after the plan finished; the newer-run load
// of a run that planned the same), and is cleared when a different plan lands.
describe("an Edit Plan's review when a server run's plan lands on it", () => {
  const PLAN = { version: 1, segments: [{ id: "seg-0", inMs: 0, outMs: 4000, video: "cam" }, { id: "seg-1", inMs: 6000, outMs: 9000, video: "cam" }], dropped: [] }
  const EDIT = { v: EDITED_EDL_VERSION, kind: "edl", basis: editPlanBasis(PLAN), edl: { segments: [PLAN.segments[0]], dropped: [{ inMs: 4000, outMs: 9000, reason: "manual" }] } }
  const planNode = (data: Record<string, unknown>) =>
    [{ id: "plan", type: "edit-plan", position: { x: 0, y: 0 }, data: { label: "Plan", executionStatus: "running", ...data } }] as unknown as Parameters<typeof applyBackendExecutionState>[0]
  const ran = (json: unknown) => ({ plan: { status: "completed" as const, startedAt: RAN_AT, completedAt: "2026-10-04T10:02:00.000Z", output: { json } } })

  it("the same plan landing keeps the edit (a reopen mid-run, after the plan finished)", () => {
    // The plan comes back from the execution row as a new object, keys reordered.
    const [out] = applyBackendExecutionState(planNode({ generatedJson: PLAN, editedEdl: EDIT }), ran({ dropped: [], segments: PLAN.segments, version: 1 }))
    const data = out!.data as Record<string, unknown>
    expect(data.executionStatus).toBe("completed")
    expect(data.editedEdl).toEqual(EDIT)
  })

  it("a different plan landing clears the edit", () => {
    const replanned = { ...PLAN, segments: [PLAN.segments[1]] }
    const [out] = applyBackendExecutionState(planNode({ generatedJson: PLAN, editedEdl: EDIT }), ran(replanned))
    const data = out!.data as Record<string, unknown>
    expect(data.generatedJson).toEqual(replanned)
    expect(data.editedEdl).toBeUndefined()
  })
})

describe("useWorkflowPersistence — a Trailer run that finished while the tab was closed (via load)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("reopens with every format landed as results (one row per format, its run's stamps), the list, and the failed format named", async () => {
    const earlier = { url: "https://r2/old.mp4", jobId: "job-0", quality: "final", format: "9:16", timestamp: "t0" }
    const nodes = [
      makeNode({
        id: "tr",
        type: "episode-trailer",
        data: { label: "Trailer", executionStatus: "running", currentJobId: VALID_UUID, generatedResults: [earlier] },
      }),
    ]
    mockGetBatchJobStatus.mockResolvedValue([
      {
        id: VALID_UUID,
        status: "completed",
        output_data: {
          videoUrl: "https://r2/t-916.mp4",
          formats: [{ format: "9:16", url: "https://r2/t-916.mp4" }, { format: "1:1", url: "https://r2/t-11.mp4" }],
          failedFormats: ["4:5"],
          json: { version: 1, segments: [] },
          quality: "final",
          planBasis: "0123456789abcdef",
          renderBasis: "fedcba9876543210",
          useCaseSettings: { formats: ["9:16", "1:1", "4:5"] },
        },
        error_message: null,
      },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const data = getSyncedNodes()[0].data as Record<string, unknown>
    const results = data.generatedResults as Array<Record<string, unknown>>
    expect(results.map((r) => [r.url, r.format, r.jobId, r.quality, r.planBasis, r.renderBasis])).toEqual([
      ["https://r2/t-916.mp4", "9:16", VALID_UUID, "final", "0123456789abcdef", "fedcba9876543210"],
      ["https://r2/t-11.mp4", "1:1", VALID_UUID, "final", "0123456789abcdef", "fedcba9876543210"],
      [earlier.url, earlier.format, earlier.jobId, earlier.quality, undefined, undefined],
    ])
    expect(data).toMatchObject({
      executionStatus: "completed",
      activeResultIndex: 0,
      generatedVideoUrl: "https://r2/t-916.mp4",
      __listResults: ["https://r2/t-916.mp4", "https://r2/t-11.mp4"],
      failedFormats: ["4:5"],
    })
    const stamp = { quality: "final", planBasis: "0123456789abcdef", renderBasis: "fedcba9876543210", jobId: VALID_UUID }
    expect(data.__listResultStamps).toEqual([stamp, stamp])
    expect(results[0]).toMatchObject({ failedFormats: ["4:5"] })
  })
})

describe("applyCompletedExecutionResults — a server-run Trailer reopens with every format", () => {
  it("one row per format, each naming the wrapper with the run's stamps and its format; the failed format named", () => {
    const JOB = "00000000-0000-4000-8000-0000000000e1"
    const stamp = { quality: "final", planBasis: "0123456789abcdef", renderBasis: "fedcba9876543210", jobId: JOB }
    const nodes = [makeNode({ id: "tr", type: "episode-trailer", data: { label: "Trailer", executionStatus: "running" } })] as never
    const [out] = applyCompletedExecutionResults(nodes, {
      tr: {
        status: "completed",
        startedAt: "2026-10-18T10:00:00.000Z",
        jobId: JOB,
        output: {
          videoUrl: "https://r2/t-916.mp4",
          listResults: ["https://r2/t-916.mp4", "https://r2/t-11.mp4"],
          listResultStamps: [stamp, stamp],
          formats: [{ format: "9:16", url: "https://r2/t-916.mp4" }, { format: "1:1", url: "https://r2/t-11.mp4" }],
          failedFormats: ["4:5"],
          quality: "final",
        },
      },
    } as never, null)
    const data = (out as { data: Record<string, unknown> }).data
    const results = data.generatedResults as Array<Record<string, unknown>>
    expect(results.map((r) => [r.url, r.format, r.jobId, r.quality, r.planBasis, r.renderBasis])).toEqual([
      ["https://r2/t-916.mp4", "9:16", JOB, "final", "0123456789abcdef", "fedcba9876543210"],
      ["https://r2/t-11.mp4", "1:1", JOB, "final", "0123456789abcdef", "fedcba9876543210"],
    ])
    expect(data).toMatchObject({ failedFormats: ["4:5"], __listResults: ["https://r2/t-916.mp4", "https://r2/t-11.mp4"] })
  })
})

describe("a Clip Pack run reopens with every clip on both load lanes — one not rendered, one uncaptioned", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  const clipsOf = () => [
    { url: "https://r2/c0.mp4", quality: "final", clipKey: "k0", title: "The pivot", planBasis: "p0", renderBasis: "r0", thumbnailUrl: "https://r2/c0.png" },
    { url: "https://r2/c1.mp4", quality: "final", clipKey: "k1", title: "The money", planBasis: "p1", renderBasis: "r1", thumbnailUrl: "https://r2/c1.png", captionsFailed: true },
  ]
  const rowsOf = (results: Array<Record<string, unknown>>) =>
    results.map((r) => [r.url, r.clipKey, r.title, r.jobId, r.quality, r.planBasis, r.renderBasis, r.thumbnailUrl, r.captionsFailed, r.failedClips])

  it("a job that finished while the tab was closed (via load): one row per clip with its own stamps, the list, the count named", async () => {
    const earlier = { url: "https://r2/old.mp4", jobId: "job-0", quality: "final", clipKey: "k9", timestamp: "t0" }
    const nodes = [makeNode({ id: "cp", type: "clip-pack", data: { label: "Clip Pack", executionStatus: "running", currentJobId: VALID_UUID, generatedResults: [earlier] } })]
    mockGetBatchJobStatus.mockResolvedValue([
      {
        id: VALID_UUID,
        status: "completed",
        output_data: { videoUrl: "https://r2/c0.mp4", clips: clipsOf(), failedClips: 1, failedCaptions: 1, json: [{ version: 1 }], quality: "final", useCaseSettings: { count: 3 } },
        error_message: null,
      },
    ])
    setupSupabaseLoad({ id: "w1", name: "Test", nodes, edges: [], settings: {} })

    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })

    const data = getSyncedNodes()[0].data as Record<string, unknown>
    expect(rowsOf(data.generatedResults as Array<Record<string, unknown>>)).toEqual([
      ["https://r2/c0.mp4", "k0", "The pivot", VALID_UUID, "final", "p0", "r0", "https://r2/c0.png", undefined, 1],
      ["https://r2/c1.mp4", "k1", "The money", VALID_UUID, "final", "p1", "r1", "https://r2/c1.png", true, 1],
      [earlier.url, "k9", undefined, earlier.jobId, earlier.quality, undefined, undefined, undefined, undefined, undefined],
    ])
    expect(data).toMatchObject({ executionStatus: "completed", activeResultIndex: 0, generatedVideoUrl: "https://r2/c0.mp4", __listResults: ["https://r2/c0.mp4", "https://r2/c1.mp4"], failedClips: 1 })
    expect(data.__listResultStamps).toEqual([
      { quality: "final", clipKey: "k0", planBasis: "p0", renderBasis: "r0", thumbnailUrl: "https://r2/c0.png", jobId: VALID_UUID },
      { quality: "final", clipKey: "k1", planBasis: "p1", renderBasis: "r1", thumbnailUrl: "https://r2/c1.png", jobId: VALID_UUID },
    ])
  })

  it("a server run reopened from its execution (applyCompletedExecutionResults)", () => {
    const JOB = "00000000-0000-4000-8000-0000000000e2"
    const stamps = [
      { quality: "final", clipKey: "k0", planBasis: "p0", renderBasis: "r0", thumbnailUrl: "https://r2/c0.png", jobId: JOB },
      { quality: "final", clipKey: "k1", planBasis: "p1", renderBasis: "r1", thumbnailUrl: "https://r2/c1.png", jobId: JOB },
    ]
    const nodes = [makeNode({ id: "cp", type: "clip-pack", data: { label: "Clip Pack", executionStatus: "running" } })] as never
    const [out] = applyCompletedExecutionResults(nodes, {
      cp: {
        status: "completed",
        startedAt: "2026-10-18T10:00:00.000Z",
        jobId: JOB,
        output: { videoUrl: "https://r2/c0.mp4", listResults: ["https://r2/c0.mp4", "https://r2/c1.mp4"], listResultStamps: stamps, clips: clipsOf(), failedClips: 1, failedCaptions: 1, quality: "final" },
      },
    } as never, null)
    const data = (out as { data: Record<string, unknown> }).data
    expect(rowsOf(data.generatedResults as Array<Record<string, unknown>>)).toEqual([
      ["https://r2/c0.mp4", "k0", "The pivot", JOB, "final", "p0", "r0", "https://r2/c0.png", undefined, 1],
      ["https://r2/c1.mp4", "k1", "The money", JOB, "final", "p1", "r1", "https://r2/c1.png", true, 1],
    ])
    expect(data).toMatchObject({ failedClips: 1, __listResults: ["https://r2/c0.mp4", "https://r2/c1.mp4"], __listResultStamps: stamps })
  })
})

// ---------------------------------------------------------------------------
// A stored reference task type on load (decided 2026-11-13). Every write holds
// the rule, but a value stored before it did is still in the row: the load
// removes it (`withListedReferenceTaskTypes`) before the store sees the graph,
// so it can never come back on a later switch to Seedance 2.5, and writes the
// cleaned graph back — never on a read-only document, which is cleaned in
// memory only.
// ---------------------------------------------------------------------------

describe("useWorkflowPersistence — load, a stored reference task type", () => {
  const at = { x: 0, y: 0 }
  const KLING = { id: "kling", type: "generate-video", position: at, data: { label: "Kling", provider: "kling-3.0", prompt: "a cat", referenceTaskType: "edit" } }
  const SD25 = { id: "sd25", type: "generate-video", position: at, data: { label: "Seedance", provider: "seedance-2-5", prompt: "a cat", referenceTaskType: "edit" } }
  const KLING_CLEAN = { id: "kling", type: "generate-video", position: at, data: { label: "Kling", provider: "kling-3.0", prompt: "a cat" } }

  /** Serves the row; records every `update` payload written to `workflows`. */
  function serveRow(row: Record<string, unknown>): Array<Record<string, unknown>> {
    const updates: Array<Record<string, unknown>> = []
    const answered = { data: { updated_at: "2026-01-02T00:00:00Z", version: 7 }, error: null }
    const tail = { select: () => ({ maybeSingle: async () => answered }), eq: () => tail }
    mockSupabaseFrom.mockReturnValue({
      select: () => rowQuery({ updated_at: "2026-01-01T00:00:00Z", user_id: "u1", version: 6, ...row }),
      update: (payload: Record<string, unknown>) => {
        updates.push(payload)
        return { eq: () => tail }
      },
    })
    return updates
  }

  beforeEach(() => {
    vi.clearAllMocks()
    returned.length = 0
    mockGetBatchJobStatus.mockResolvedValue([])
    mockListWorkflowExecutions.mockResolvedValue({ data: [] })
  })

  it("hands the store the graph without the stale value, and writes the cleaned graph back", async () => {
    const updates = serveRow({ id: "w1", name: "Test", nodes: [KLING, SD25], edges: [], settings: {} })
    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })
    expect(getSyncedNodes()).toStrictEqual([KLING_CLEAN, SD25])
    const written = updates.filter((u) => Array.isArray(u.nodes))
    expect(written).toHaveLength(1)
    expect(written[0]!.nodes).toStrictEqual([KLING_CLEAN, SD25])
  })

  it("a graph without such a value is handed over as stored and causes no write-back", async () => {
    const updates = serveRow({ id: "w1", name: "Test", nodes: [SD25], edges: [], settings: {} })
    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })
    expect(getSyncedNodes()).toStrictEqual([SD25])
    expect(updates.filter((u) => Array.isArray(u.nodes))).toEqual([])
  })

  // A document owned only through a node's keys is not read-only in the editor,
  // but it is codec-owned (`isCodecOwnedDocument`, the server's predicate): its
  // write guard refuses any other writer's change, so it is cleaned in memory only.
  it.each([
    ["keyframeId", { keyframeId: "kf-1" }],
    ["sequenceBinding", { sequenceBinding: { sequenceId: "seq-1" } }],
    ["requiredCapabilities", { requiredCapabilities: ["studio-dependent-frames-v1"] }],
  ])("a document codec-owned only through a node's %s is cleaned in the store and not saved back", async (_key, extra) => {
    const owned = { id: "kf", type: "generate-image", position: at, data: { label: "Frame", ...extra } }
    const updates = serveRow({ id: "w1", name: "Test", nodes: [owned, KLING, SD25], edges: [], settings: {} })
    const { result } = renderHook(() => useWorkflowPersistence("p1"))
    await act(async () => {
      await result.current.load("w1")
    })
    expect(getSyncedNodes()).toStrictEqual([owned, KLING_CLEAN, SD25])
    expect(updates.filter((u) => Array.isArray(u.nodes))).toEqual([])
  })

  it("a read-only document is cleaned in memory only: nothing is written back", async () => {
    const updates = serveRow({ id: "w1", name: "A production", nodes: [KLING, SD25], edges: [], settings: { studio: { shots: [] } } })
    const getState = useWorkflowStore.getState
    Object.assign(useWorkflowStore, { getState: () => ({ ...getState(), isReadOnly: true }) })
    try {
      const { result } = renderHook(() => useWorkflowPersistence("p1"))
      await act(async () => {
        await result.current.load("w1")
      })
    } finally {
      Object.assign(useWorkflowStore, { getState })
    }
    expect(getSyncedNodes()).toStrictEqual([KLING_CLEAN, SD25])
    expect(updates.filter((u) => Array.isArray(u.nodes))).toEqual([])
  })
})
