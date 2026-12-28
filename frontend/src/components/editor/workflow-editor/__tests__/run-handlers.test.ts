import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

// ---------------------------------------------------------------------------
// Mock variables (declared before vi.mock calls)
// ---------------------------------------------------------------------------

const mockUpdateNodeData = vi.fn<WorkflowState["updateNodeData"]>()
const mockMarkNodesStatus = vi.fn()
const mockToastError = vi.fn()
const mockToastSuccess = vi.fn()
const mockToastInfo = vi.fn()
const mockExecuteNode = vi.fn()
const mockExecuteNodeForList = vi.fn()
const mockRejectAllManualEdits = vi.fn()
const mockBuildExecutionLevels = vi.fn()
const mockGetEffectivelySkippedIds = vi.fn()
const mockCollapseExpandedClones = vi.fn()
const mockExpandLoopResults = vi.fn()
const mockGetListInputForNode = vi.fn()
const mockHasCredits = vi.fn()
const mockGetJobStatusLean = vi.fn()
const mockRunWorkflow = vi.fn()
const mockGetWorkflowExecution = vi.fn()
const mockConfirmLink = vi.fn()
let mockNodes: WorkflowNode[] = []
let mockEdges: WorkflowEdge[] = []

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
      nodes: mockNodes,
      edges: mockEdges,
      updateNodeData: mockUpdateNodeData,
      markNodesStatus: mockMarkNodesStatus,
      // Default dirty so the run handlers exercise the pre-Run save() path;
      // the isDirty save-skip is unit-tested separately.
      isDirty: true,
      workflowId: "wf-mock-1",
    }),
  },
}))

vi.mock("@/lib/api", () => ({
  getJobStatusLean: (...args: unknown[]) => mockGetJobStatusLean(...args),
  getUserCredits: vi.fn(),
  runWorkflow: (...args: unknown[]) => mockRunWorkflow(...args),
  getWorkflowExecution: (...args: unknown[]) => mockGetWorkflowExecution(...args),
  // The handler wraps runWorkflow in withDedupRaceRetry — for tests we
  // pass through immediately, since the dedup-race retry behavior is
  // unit-tested elsewhere (against the api.ts wrapper directly). This
  // keeps the run-handlers tests focused on the BFS / pending-state /
  // error-shape behavior they were written to cover.
  withDedupRaceRetry: <T,>(fn: () => Promise<T>) => fn(),
  WorkflowAlreadyRunningError: class WorkflowAlreadyRunningError extends Error {
    executionId: string
    constructor(executionId: string) {
      super("already running")
      this.name = "WorkflowAlreadyRunningError"
      this.executionId = executionId
    }
  },
  // A single node's failed run asks whether it was this refusal (handleRunSingleNode's catch).
  NodaroConnectionRequiredError: class NodaroConnectionRequiredError extends Error {},
}))

vi.mock("@/lib/supabase", () => ({
  createClient: () => ({
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: null } }),
    },
  }),
}))

vi.mock("@/hooks/use-auth", () => ({
  getCachedUserId: () => "u1",
}))

vi.mock("@/lib/edition", () => ({
  hasCredits: () => mockHasCredits(),
}))

vi.mock("@/lib/query-client", () => ({
  queryClient: { fetchQuery: vi.fn() },
}))

vi.mock("@/lib/query-keys", () => ({
  queryKeys: {
    credits: { balance: (id: string) => ["credits", "balance", id] },
  },
}))

vi.mock("@/ee/hooks/use-model-credits", () => ({
  getCachedCredits: vi.fn(),
}))

vi.mock("../types", () => ({
  WorkflowStaleError: class WorkflowStaleError extends Error {
    constructor() {
      super("Workflow changed during execution")
    }
  },
  MAX_CONSECUTIVE_POLL_FAILURES: 5,
  // The real transition rule, written through so the hold cases below can
  // assert on the patch `getJobStatusLeanForNode` produces.
  updateAwaitingReviewIfChanged: (
    nodeId: string,
    awaiting: boolean,
    updateFn: (id: string, data: Record<string, unknown>) => void,
  ) => {
    const prev = mockNodes.find((n) => n.id === nodeId)?.data?.jobAwaitingReview
    if (awaiting !== Boolean(prev)) updateFn(nodeId, { jobAwaitingReview: awaiting })
  },
  NODE_CREDIT_COSTS: { "generate-image": 1 } as Record<string, number>,
  isExecutableNode: (n: WorkflowNode) => {
    const EXECUTABLE = new Set([
      "generate-image",
      "image-to-video",
      "generate-video",
      "generate-script",
      "text-to-speech",
      "dubbing",
    ])
    return EXECUTABLE.has(n.type ?? "")
  },
  getCostMultiplier: () => 1,
  getCostFactors: () => ({ fanOut: 1, units: 1, unitKind: null }),
  countVideoPro: () => undefined,
}))

vi.mock("../execution-graph", () => ({
  buildExecutionLevels: (...args: unknown[]) =>
    mockBuildExecutionLevels(...args),
  getEffectivelySkippedIds: (...args: unknown[]) =>
    mockGetEffectivelySkippedIds(...args),
  collapseExpandedClones: (...args: unknown[]) =>
    mockCollapseExpandedClones(...args),
}))

vi.mock("../node-input-resolver", () => ({
  getListInputForNode: (...args: unknown[]) =>
    mockGetListInputForNode(...args),
  // The run path asks for the whole fan-out (items + rows + driving handle);
  // derive it from the same stub so every existing case keeps its meaning.
  getListFanOutForNode: (...args: unknown[]) => {
    const items = mockGetListInputForNode(...args) as string[] | null | undefined
    return items ? { items, rowIndices: items.map((_, i) => i), targetHandle: "prompt" } : undefined
  },
}))

vi.mock("../execute-node", () => ({
  executeNode: (...args: unknown[]) => mockExecuteNode(...args),
  rejectAllManualEdits: (...args: unknown[]) =>
    mockRejectAllManualEdits(...args),
}))

vi.mock("../list-execution", () => ({
  executeNodeForList: (...args: unknown[]) =>
    mockExecuteNodeForList(...args),
  expandLoopResults: (...args: unknown[]) => mockExpandLoopResults(...args),
}))

// ---------------------------------------------------------------------------
// Imports (after mocks)
// ---------------------------------------------------------------------------

import {
  handleRun,
  handleRunSingleNode,
  handleRunFromHere,
  handleRunSelected,
  clearConnectedListRows,
  resetNodeAccumulation,
  restorePollingForRunningJobs,
  RUN_CONFIRM_CREDITS,
  detachActiveWorkflowStream,
} from "../run-handlers"

// A Run started by a test leaves the module's stream slot taken; the next test
// would meet a run "already followed" and its Run would (rightly) refuse.
afterEach(() => detachActiveWorkflowStream())
import { getCachedCredits } from "@/ee/hooks/use-model-credits"
import { clearNodeLinkRights, tickNodeLinkRights } from "@/lib/node-link-rights"
import type { SceneNodeType, WorkflowEdge, WorkflowNode, WorkflowNodeBase } from "@/types/nodes"
import { nodeOf, workflowNode } from "@/test-utils/typed-mocks"
import type { WorkflowState } from "@/hooks/use-workflow-store"
import { executionContext, pollIntervals } from "@/test-utils/typed-mocks-workflow-editor"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const makeCtx = executionContext

/** A node of `type` labelled with its type; `extras` sets its own fields (selection, position). */
function makeNode(id: string, type: SceneNodeType = "generate-image", extras: Partial<WorkflowNodeBase> = {}): WorkflowNode {
  return workflowNode(id, type, {}, extras)
}

function makeEdge(source: string, target: string) {
  return { id: `${source}->${target}`, source, target }
}

/**
 * A start a deployment's wallet declined, as the request client throws it: the message of a
 * decline that says nothing, the refusal on the error (the toast's words and button).
 */
function walletDeclined() {
  return Object.assign(new Error("The shared wallet could not authorize this generation."), {
    code: "external_wallet_denied",
    walletRefusal: { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example/plans" },
  })
}

// ---------------------------------------------------------------------------
// Common test setup
// ---------------------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks()
  mockNodes = []
  mockEdges = []

  mockCollapseExpandedClones.mockReturnValue({
    nodes: mockNodes,
    edges: mockEdges,
  })
  mockBuildExecutionLevels.mockReturnValue([mockNodes])
  mockGetEffectivelySkippedIds.mockReturnValue(new Set())
  mockExecuteNode.mockResolvedValue(undefined)
  mockExecuteNodeForList.mockResolvedValue(undefined)
  mockGetListInputForNode.mockReturnValue(null)
  mockHasCredits.mockReturnValue(false)
  mockRunWorkflow.mockResolvedValue({ executionId: "exec-1" })
})

// ---------------------------------------------------------------------------
// handleRun
// ---------------------------------------------------------------------------

describe("handleRun", () => {
  it("shows error toast when no executable nodes", async () => {
    const nonExecNode = makeNode("n1", "text-prompt")
    mockNodes.push(nonExecNode)
    mockCollapseExpandedClones.mockReturnValue({
      nodes: [nonExecNode],
      edges: [],
    })

    const ctx = makeCtx()
    const save = vi.fn().mockResolvedValue(undefined)
    const setIsRunning = vi.fn()

    await handleRun(ctx, "p1", "wf-1", save, setIsRunning)

    expect(mockToastError).toHaveBeenCalledWith(
      expect.stringContaining("No executable nodes found"),
    )
    expect(setIsRunning).not.toHaveBeenCalled()
  })

  it("shows error toast when workflowId is null", async () => {
    const node = makeNode("n1", "generate-image")
    mockCollapseExpandedClones.mockReturnValue({
      nodes: [node],
      edges: [],
    })

    const ctx = makeCtx()
    const save = vi.fn().mockResolvedValue(undefined)
    const setIsRunning = vi.fn()

    await handleRun(ctx, "p1", null, save, setIsRunning)

    expect(mockToastError).toHaveBeenCalledWith(
      "Save the workflow before running.",
    )
  })

  it("calls rejectAllManualEdits and collapseExpandedClones", async () => {
    const node = makeNode("n1", "generate-image")
    mockCollapseExpandedClones.mockReturnValue({
      nodes: [node],
      edges: [],
    })
    mockRunWorkflow.mockResolvedValue({ executionId: "exec-1" })

    const ctx = makeCtx()
    const save = vi.fn().mockResolvedValue(undefined)
    const setIsRunning = vi.fn()

    await handleRun(ctx, "p1", "wf-1", save, setIsRunning)

    expect(mockRejectAllManualEdits).toHaveBeenCalled()
    expect(mockCollapseExpandedClones).toHaveBeenCalled()
  })

  it("saves project before running", async () => {
    const node = makeNode("n1", "generate-image")
    mockCollapseExpandedClones.mockReturnValue({
      nodes: [node],
      edges: [],
    })
    mockRunWorkflow.mockResolvedValue({ executionId: "exec-1" })

    const ctx = makeCtx()
    const save = vi.fn().mockResolvedValue(undefined)
    const setIsRunning = vi.fn()

    await handleRun(ctx, "p1", "wf-1", save, setIsRunning)

    expect(save).toHaveBeenCalledWith("p1")
  })

  it("calls runWorkflow and sets isRunning", async () => {
    const node = makeNode("n1", "generate-image")
    mockCollapseExpandedClones.mockReturnValue({
      nodes: [node],
      edges: [],
    })
    mockRunWorkflow.mockResolvedValue({ executionId: "exec-1" })

    const ctx = makeCtx()
    const save = vi.fn().mockResolvedValue(undefined)
    const setIsRunning = vi.fn()

    await handleRun(ctx, "p1", "wf-1", save, setIsRunning)

    // Third arg is the per-click idempotency key (UUID generated in handler);
    // the fourth, no overrides: no node of this run hands its own link on.
    expect(mockRunWorkflow).toHaveBeenCalledWith("wf-1", undefined, expect.any(String), undefined)
    expect(setIsRunning).toHaveBeenCalledWith(true)
  })

  describe("a Dubbing node's Source link (node-link-rights.ts)", () => {
    const LINK = "https://example.com/talks/keynote"
    const dub = () => nodeOf("d1", "dubbing", { label: "French dub", targetLanguage: "fr", sourceUrl: LINK })
    afterEach(() => clearNodeLinkRights())

    it("its box ticked: the run carries this run's confirmation for it as the node's override", async () => {
      const node = dub()
      mockNodes.push(node)
      mockCollapseExpandedClones.mockReturnValue({ nodes: [node], edges: [] })
      mockConfirmLink.mockResolvedValue({ id: "conf-1", declarationVersion: 1, expiresAt: "2026-11-04T12:00:00Z" })
      tickNodeLinkRights("d1", LINK)
      await handleRun(makeCtx(), "p1", "wf-1", vi.fn().mockResolvedValue(undefined), vi.fn())
      expect(mockConfirmLink).toHaveBeenCalledWith(LINK)
      expect(mockRunWorkflow).toHaveBeenCalledWith("wf-1", undefined, expect.any(String), { inputOverrides: { d1: { rightsConfirmationId: "conf-1" } } })
    })

    it("its box not ticked: the run does not start, and the node is named", async () => {
      const node = dub()
      mockNodes.push(node)
      mockCollapseExpandedClones.mockReturnValue({ nodes: [node], edges: [] })
      await handleRun(makeCtx(), "p1", "wf-1", vi.fn().mockResolvedValue(undefined), vi.fn())
      expect(mockRunWorkflow).not.toHaveBeenCalled()
      expect(mockConfirmLink).not.toHaveBeenCalled()
      expect(mockToastError).toHaveBeenCalledWith(expect.stringContaining("French dub"), expect.anything())
    })
  })

  it("marks nodes as pending before calling backend", async () => {
    const node = makeNode("n1", "generate-image")
    mockCollapseExpandedClones.mockReturnValue({
      nodes: [node],
      edges: [],
    })
    mockRunWorkflow.mockResolvedValue({ executionId: "exec-1" })

    const ctx = makeCtx()
    const save = vi.fn().mockResolvedValue(undefined)
    const setIsRunning = vi.fn()

    await handleRun(ctx, "p1", "wf-1", save, setIsRunning)

    expect(mockMarkNodesStatus).toHaveBeenCalledWith(["n1"], "pending")
  })

  it("clears pending states and shows error on backend failure", async () => {
    const node = makeNode("n1", "generate-image")
    mockCollapseExpandedClones.mockReturnValue({
      nodes: [node],
      edges: [],
    })
    mockRunWorkflow.mockRejectedValue(new Error("Server error"))

    const ctx = makeCtx()
    const save = vi.fn().mockResolvedValue(undefined)
    const setIsRunning = vi.fn()

    await handleRun(ctx, "p1", "wf-1", save, setIsRunning)

    expect(mockToastError).toHaveBeenCalledWith(
      "Failed to start workflow",
      expect.objectContaining({ description: "Server error" }),
    )
    // No wallet offer: no button, as before.
    expect(mockToastError.mock.calls[0]![1]).not.toHaveProperty("action")
    // Should clear pending states
    expect(mockMarkNodesStatus).toHaveBeenCalledWith(["n1"], undefined)
    expect(setIsRunning).toHaveBeenCalledWith(false)
  })

  it("a start a deployment's wallet declined with a next step keeps the wallet's button", async () => {
    mockCollapseExpandedClones.mockReturnValue({ nodes: [makeNode("n1", "generate-image")], edges: [] })
    mockRunWorkflow.mockRejectedValue(walletDeclined())

    await handleRun(makeCtx(), "p1", "wf-1", vi.fn().mockResolvedValue(undefined), vi.fn())

    // The refusal's sentence stays, and the wallet's reason follows it.
    expect(mockToastError).toHaveBeenCalledWith(
      "Failed to start workflow",
      expect.objectContaining({ description: "The shared wallet could not authorize this generation. You've reached today's limit. Try again tomorrow.", action: expect.objectContaining({ label: "Upgrade your plan" }) }),
    )
  })
})

// ---------------------------------------------------------------------------
// handleRunSingleNode
// ---------------------------------------------------------------------------

describe("handleRunSingleNode", () => {
  it("returns early when node not found", async () => {
    mockNodes = []
    const ctx = makeCtx()
    const save = vi.fn().mockResolvedValue(undefined)
    const setIsRunning = vi.fn()
    const pollIntervalsRef = pollIntervals()

    await handleRunSingleNode(
      "missing",
      ctx,
      "p1",
      save,
      setIsRunning,
      pollIntervalsRef,
    )

    expect(setIsRunning).not.toHaveBeenCalled()
    expect(mockExecuteNode).not.toHaveBeenCalled()
  })

  it("shows error for non-executable node", async () => {
    const node = makeNode("n1", "text-prompt")
    mockNodes = [node]
    const ctx = makeCtx()
    const save = vi.fn().mockResolvedValue(undefined)
    const setIsRunning = vi.fn()
    const pollIntervalsRef = pollIntervals()

    await handleRunSingleNode(
      "n1",
      ctx,
      "p1",
      save,
      setIsRunning,
      pollIntervalsRef,
    )

    expect(mockToastError).toHaveBeenCalledWith(
      "This node type cannot be run individually.",
    )
    expect(setIsRunning).not.toHaveBeenCalled()
  })

  it("calls executeNode for single node", async () => {
    const node = makeNode("n1", "generate-image")
    mockNodes = [node]
    mockGetListInputForNode.mockReturnValue(null)

    const ctx = makeCtx()
    const save = vi.fn().mockResolvedValue(undefined)
    const setIsRunning = vi.fn()
    const pollIntervalsRef = pollIntervals()

    await handleRunSingleNode(
      "n1",
      ctx,
      "p1",
      save,
      setIsRunning,
      pollIntervalsRef,
    )

    // Wait for the .finally() to run
    await vi.waitFor(() => {
      expect(mockExecuteNode).toHaveBeenCalledWith(node, ctx)
    })
    expect(setIsRunning).toHaveBeenCalledWith(true)
    expect(save).toHaveBeenCalledWith("p1")
  })

  it("a run a deployment's wallet declined: the handler writes nothing of the wallet itself, every single run tells it where it rejects (executeNode)", async () => {
    const node = makeNode("n1", "generate-image")
    mockNodes = [node]
    mockExecuteNode.mockImplementation(() => {
      // The executor writes the failure before it throws (here, by hand: the store is mocked).
      node.data = { ...node.data, executionStatus: "failed", errorMessage: "The shared wallet could not authorize this generation." }
      return Promise.reject(walletDeclined())
    })

    await handleRunSingleNode("n1", makeCtx(), "p1", vi.fn().mockResolvedValue(undefined), vi.fn(), pollIntervals())
    await vi.waitFor(() => expect(mockExecuteNode).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 0))
    expect(mockUpdateNodeData.mock.calls.filter(([, patch]) => "walletRefusal" in (patch as object))).toEqual([])
  })

  it("any other failure, or a node the run left unfailed, writes nothing of the wallet", async () => {
    const node = makeNode("n1", "generate-image")
    mockNodes = [node]
    mockExecuteNode.mockImplementationOnce(() => {
      node.data = { ...node.data, executionStatus: "failed" }
      return Promise.reject(new Error("Provider timed out"))
    })
    await handleRunSingleNode("n1", makeCtx(), "p1", vi.fn().mockResolvedValue(undefined), vi.fn(), pollIntervals())
    // A node a Stop or a later run already moved on from is no failure to annotate.
    mockExecuteNode.mockImplementationOnce(() => {
      node.data = { ...node.data, executionStatus: "idle" }
      return Promise.reject(walletDeclined())
    })
    await handleRunSingleNode("n1", makeCtx(), "p1", vi.fn().mockResolvedValue(undefined), vi.fn(), pollIntervals())
    await vi.waitFor(() => expect(mockExecuteNode).toHaveBeenCalledTimes(2))
    await new Promise((r) => setTimeout(r, 0))
    expect(mockUpdateNodeData.mock.calls.filter(([, patch]) => "walletRefusal" in (patch as object))).toEqual([])
  })

  it("calls executeNodeForList when list items exist", async () => {
    const node = makeNode("n1", "generate-image")
    mockNodes = [node]
    const listItems = ["item1", "item2", "item3"]
    mockGetListInputForNode.mockReturnValue(listItems)

    const ctx = makeCtx()
    const save = vi.fn().mockResolvedValue(undefined)
    const setIsRunning = vi.fn()
    const pollIntervalsRef = pollIntervals()

    await handleRunSingleNode(
      "n1",
      ctx,
      "p1",
      save,
      setIsRunning,
      pollIntervalsRef,
    )

    await vi.waitFor(() => {
      // …with the rest of the plan: the row each iteration reads, and the
      // handle the driving list is wired to.
      expect(mockExecuteNodeForList).toHaveBeenCalledWith(
        node,
        listItems,
        ctx,
        expect.objectContaining({ rows: [0, 1, 2], targetHandle: "prompt" }),
      )
    })
  })
})

// ---------------------------------------------------------------------------
// handleRunFromHere
// ---------------------------------------------------------------------------

describe("handleRunFromHere", () => {
  it("returns early when start node not found", async () => {
    mockCollapseExpandedClones.mockReturnValue({ nodes: [], edges: [] })

    const ctx = makeCtx()
    const save = vi.fn().mockResolvedValue(undefined)
    const setIsRunning = vi.fn()

    await handleRunFromHere("missing", ctx, "p1", save, setIsRunning)

    expect(setIsRunning).not.toHaveBeenCalled()
    expect(mockRunWorkflow).not.toHaveBeenCalled()
  })

  it("collects downstream nodes via BFS and passes nodeIds to backend", async () => {
    const nodeA = makeNode("a", "generate-image")
    const nodeB = makeNode("b", "image-to-video")
    const nodeC = makeNode("c", "text-to-speech")
    const edgeAB = makeEdge("a", "b")
    const edgeBtoC = makeEdge("b", "c")

    mockCollapseExpandedClones.mockReturnValue({
      nodes: [nodeA, nodeB, nodeC],
      edges: [edgeAB, edgeBtoC],
    })

    const ctx = makeCtx()
    const save = vi.fn().mockResolvedValue(undefined)
    const setIsRunning = vi.fn()

    await handleRunFromHere("a", ctx, "p1", save, setIsRunning)

    expect(mockRunWorkflow).toHaveBeenCalledWith(
      "wf-mock-1",
      expect.arrayContaining(["a", "b", "c"]),
      expect.any(String),
      undefined,
    )
  })

  it("treats generate-video as a downstream executable in BFS (unified video node)", async () => {
    const nodeA = makeNode("a", "generate-image")
    const nodeB = makeNode("b", "generate-video")
    const edgeAB = makeEdge("a", "b")

    mockCollapseExpandedClones.mockReturnValue({
      nodes: [nodeA, nodeB],
      edges: [edgeAB],
    })

    const ctx = makeCtx()
    const save = vi.fn().mockResolvedValue(undefined)
    const setIsRunning = vi.fn()

    await handleRunFromHere("a", ctx, "p1", save, setIsRunning)

    expect(mockRunWorkflow).toHaveBeenCalledWith(
      "wf-mock-1",
      expect.arrayContaining(["a", "b"]),
      expect.any(String),
      undefined,
    )
  })

  it("shows error when no executable nodes downstream", async () => {
    const nonExec = makeNode("n1", "text-prompt")
    mockCollapseExpandedClones.mockReturnValue({
      nodes: [nonExec],
      edges: [],
    })

    const ctx = makeCtx()
    const save = vi.fn().mockResolvedValue(undefined)
    const setIsRunning = vi.fn()

    await handleRunFromHere("n1", ctx, "p1", save, setIsRunning)

    expect(mockToastError).toHaveBeenCalledWith(
      "No executable nodes found downstream.",
    )
    expect(setIsRunning).not.toHaveBeenCalled()
  })

  it("calls runWorkflow and sets isRunning", async () => {
    const nodeA = makeNode("a", "generate-image")
    const nodeB = makeNode("b", "image-to-video")
    const edgeAB = makeEdge("a", "b")

    mockCollapseExpandedClones.mockReturnValue({
      nodes: [nodeA, nodeB],
      edges: [edgeAB],
    })

    const ctx = makeCtx()
    const save = vi.fn().mockResolvedValue(undefined)
    const setIsRunning = vi.fn()

    await handleRunFromHere("a", ctx, "p1", save, setIsRunning)

    expect(setIsRunning).toHaveBeenCalledWith(true)
    expect(mockToastInfo).toHaveBeenCalledWith(
      "Running from here...",
      expect.objectContaining({ description: "2 node(s) to run" }),
    )
    expect(save).toHaveBeenCalledWith("p1")
  })

  it("a start a deployment's wallet declined with a next step keeps the wallet's button", async () => {
    mockCollapseExpandedClones.mockReturnValue({ nodes: [makeNode("a", "generate-image"), makeNode("b", "image-to-video")], edges: [makeEdge("a", "b")] })
    mockRunWorkflow.mockRejectedValue(walletDeclined())

    await handleRunFromHere("a", makeCtx(), "p1", vi.fn().mockResolvedValue(undefined), vi.fn())

    expect(mockToastError).toHaveBeenCalledWith(
      "Failed to start execution",
      expect.objectContaining({ description: "The shared wallet could not authorize this generation. You've reached today's limit. Try again tomorrow.", action: expect.objectContaining({ label: "Upgrade your plan" }) }),
    )
  })
})

// ---------------------------------------------------------------------------
// handleRunSelected
// ---------------------------------------------------------------------------

describe("handleRunSelected", () => {
  it("a selected Dubbing node's ticked Source link rides the run as its confirmation; one not selected is not confirmed", async () => {
    const LINK = "https://example.com/talks/keynote"
    const picked = nodeOf("d1", "dubbing", { label: "Dub", targetLanguage: "fr", sourceUrl: LINK }, { selected: true })
    const other = nodeOf("d2", "dubbing", { label: "Other", targetLanguage: "de", sourceUrl: LINK }, { selected: false })
    mockNodes.push(picked, other)
    mockCollapseExpandedClones.mockReturnValue({ nodes: [picked, other], edges: [] })
    mockConfirmLink.mockResolvedValue({ id: "conf-1", declarationVersion: 1, expiresAt: "2026-11-04T12:00:00Z" })
    tickNodeLinkRights("d1", LINK)
    tickNodeLinkRights("d2", LINK)
    try {
      await handleRunSelected(makeCtx(), "p1", vi.fn().mockResolvedValue(undefined), vi.fn())
      expect(mockConfirmLink).toHaveBeenCalledTimes(1)
      expect(mockRunWorkflow).toHaveBeenCalledWith("wf-mock-1", ["d1"], expect.any(String), { inputOverrides: { d1: { rightsConfirmationId: "conf-1" } } })
    } finally {
      clearNodeLinkRights()
    }
  })

  it("shows error when no nodes selected", async () => {
    const node = makeNode("n1", "generate-image", { selected: false })
    mockCollapseExpandedClones.mockReturnValue({
      nodes: [node],
      edges: [],
    })

    const ctx = makeCtx()
    const save = vi.fn().mockResolvedValue(undefined)
    const setIsRunning = vi.fn()

    await handleRunSelected(ctx, "p1", save, setIsRunning)

    expect(mockToastError).toHaveBeenCalledWith("No nodes selected.")
    expect(setIsRunning).not.toHaveBeenCalled()
  })

  it("passes only selected node IDs to backend", async () => {
    const nodeA = makeNode("a", "generate-image", { selected: true })
    const nodeB = makeNode("b", "image-to-video", { selected: false })
    const nodeC = makeNode("c", "text-to-speech", { selected: true })

    mockCollapseExpandedClones.mockReturnValue({
      nodes: [nodeA, nodeB, nodeC],
      edges: [],
    })

    const ctx = makeCtx()
    const save = vi.fn().mockResolvedValue(undefined)
    const setIsRunning = vi.fn()

    await handleRunSelected(ctx, "p1", save, setIsRunning)

    // runWorkflow should receive only selected node IDs
    expect(mockRunWorkflow).toHaveBeenCalledWith(
      "wf-mock-1",
      expect.arrayContaining(["a", "c"]),
      expect.any(String),
      undefined,
    )
    const calledIds = mockRunWorkflow.mock.calls[0][1]
    expect(calledIds).toHaveLength(2)
    expect(calledIds).not.toContain("b")
  })

  it("treats generate-video as executable in the selection set", async () => {
    const nodeA = makeNode("a", "generate-image", { selected: true })
    const nodeB = makeNode("b", "generate-video", { selected: true })

    mockCollapseExpandedClones.mockReturnValue({
      nodes: [nodeA, nodeB],
      edges: [],
    })

    const ctx = makeCtx()
    const save = vi.fn().mockResolvedValue(undefined)
    const setIsRunning = vi.fn()

    await handleRunSelected(ctx, "p1", save, setIsRunning)

    expect(mockRunWorkflow).toHaveBeenCalledWith(
      "wf-mock-1",
      expect.arrayContaining(["a", "b"]),
      expect.any(String),
      undefined,
    )
  })

  it("shows error when no executable nodes in selection", async () => {
    const node = makeNode("n1", "text-prompt", { selected: true })
    mockCollapseExpandedClones.mockReturnValue({
      nodes: [node],
      edges: [],
    })

    const ctx = makeCtx()
    const save = vi.fn().mockResolvedValue(undefined)
    const setIsRunning = vi.fn()

    await handleRunSelected(ctx, "p1", save, setIsRunning)

    expect(mockToastError).toHaveBeenCalledWith(
      "No executable nodes in selection.",
    )
    expect(setIsRunning).not.toHaveBeenCalled()
  })

  it("calls runWorkflow and sets isRunning", async () => {
    const nodeA = makeNode("a", "generate-image", { selected: true })
    const nodeB = makeNode("b", "image-to-video", { selected: true })

    mockCollapseExpandedClones.mockReturnValue({
      nodes: [nodeA, nodeB],
      edges: [],
    })

    const ctx = makeCtx()
    const save = vi.fn().mockResolvedValue(undefined)
    const setIsRunning = vi.fn()

    await handleRunSelected(ctx, "p1", save, setIsRunning)

    expect(setIsRunning).toHaveBeenCalledWith(true)
    expect(mockToastInfo).toHaveBeenCalledWith(
      "Running selected nodes...",
      expect.objectContaining({ description: "2 node(s) to run" }),
    )
    expect(save).toHaveBeenCalledWith("p1")
  })
})

// ---------------------------------------------------------------------------
// clearConnectedListRows
// ---------------------------------------------------------------------------

describe("clearConnectedListRows", () => {
  it("clears rows on a list node whose only column is connected to upstream", () => {
    const listNode: WorkflowNode = nodeOf("list-1", "list", {
      label: "List",
      columns: [{ id: "c1", name: "c1", type: "text", handleId: "col_c1", connectedSourceId: "upstream-1" }],
      // Stale rows persisted from previous run's upstream output.
      rows: [["stale-1"], ["stale-2"], ["stale-3"]],
    })

    clearConnectedListRows([listNode])

    // Fully-connected → collapses to a single empty row so the live upstream
    // resolver drives row count from scratch.
    expect(mockUpdateNodeData).toHaveBeenCalledWith("list-1", { rows: [[""]] })
  })

  it("only clears cells in connected columns, preserves manual columns", () => {
    const listNode: WorkflowNode = nodeOf("loop-1", "list", {
      label: "Table",
      columns: [
        { id: "c1", name: "c1", type: "text", handleId: "col_c1", connectedSourceId: "up-1" },
        { id: "c2", name: "c2", type: "text", handleId: "col_c2" }, // manual
      ],
      rows: [
        ["from-upstream-1", "manual-a"],
        ["from-upstream-2", "manual-b"],
      ],
    })

    clearConnectedListRows([listNode])

    // Manual column kept, connected column cleared.
    expect(mockUpdateNodeData).toHaveBeenCalledWith("loop-1", {
      rows: [
        ["", "manual-a"],
        ["", "manual-b"],
      ],
    })
  })

  it("skips list/loop nodes with no connected columns (fully manual table)", () => {
    const manualList: WorkflowNode = nodeOf("list-manual", "list", {
      label: "Manual List",
      columns: [{ id: "c1", name: "c1", type: "text", handleId: "col_c1" }], // no connectedSourceId
      rows: [["user-typed-1"], ["user-typed-2"]],
    })

    clearConnectedListRows([manualList])

    // Fully-manual tables untouched so user-entered rows are preserved.
    expect(mockUpdateNodeData).not.toHaveBeenCalled()
  })

  it("skips non-list/loop node types", () => {
    const imgNode: WorkflowNode = nodeOf("img-1", "generate-image", { label: "Image", rows: [["whatever"]] })

    clearConnectedListRows([imgNode])

    expect(mockUpdateNodeData).not.toHaveBeenCalled()
  })

  it("handles list node with no columns defined (legacy/uninitialized)", () => {
    const legacyList: WorkflowNode = nodeOf("list-legacy", "list", { label: "Legacy", items: "line1\nline2" })

    clearConnectedListRows([legacyList])

    // Nothing to clear when there are no columns — legacy `items` format
    // isn't upstream-driven.
    expect(mockUpdateNodeData).not.toHaveBeenCalled()
  })

  it("runs across multiple list/loop nodes in a single pass", () => {
    const nodes: WorkflowNode[] = [
      nodeOf("list-a", "list", {
        columns: [{ id: "c1", name: "c1", type: "text", handleId: "col_c1", connectedSourceId: "up" }],
        rows: [["x"]],
      }),
      nodeOf("list-b", "list", {
        columns: [{ id: "c1", name: "c1", type: "text", handleId: "col_c1", connectedSourceId: "up" }],
        rows: [["y"], ["z"]],
      }),
    ]

    clearConnectedListRows(nodes)

    expect(mockUpdateNodeData).toHaveBeenCalledTimes(2)
    expect(mockUpdateNodeData).toHaveBeenCalledWith("list-a", { rows: [[""]] })
    expect(mockUpdateNodeData).toHaveBeenCalledWith("list-b", { rows: [[""]] })
  })
})

// ---------------------------------------------------------------------------
// Run handlers — clearConnectedListRows integration
// ---------------------------------------------------------------------------

describe("run handlers clear connected list rows at execution start", () => {
  function makeConnectedListNode() {
    return nodeOf("list-x", "list", {
      label: "List",
      columns: [{ id: "c1", name: "c1", type: "text", handleId: "col_c1", connectedSourceId: "up-1" }],
      rows: [["stale-1"], ["stale-2"]],
    })
  }

  it("handleRun clears rows before starting the workflow", async () => {
    const listNode = makeConnectedListNode()
    const execNode = makeNode("exec", "generate-image")
    mockCollapseExpandedClones.mockReturnValue({
      nodes: [listNode, execNode],
      edges: [],
    })

    const ctx = makeCtx()
    await handleRun(ctx, "p1", "wf-1", vi.fn().mockResolvedValue(undefined), vi.fn())

    expect(mockUpdateNodeData).toHaveBeenCalledWith("list-x", { rows: [[""]] })
  })

  it("handleRunSelected clears rows even for lists outside the selection", async () => {
    // The list sits downstream of a selected exec node; the selection only
    // contains the exec node, but running it still drives the list.
    const listNode = makeConnectedListNode()
    const execNode = makeNode("exec", "generate-image", { selected: true })
    mockCollapseExpandedClones.mockReturnValue({
      nodes: [execNode, listNode],
      edges: [],
    })

    const ctx = makeCtx()
    await handleRunSelected(ctx, "p1", vi.fn().mockResolvedValue(undefined), vi.fn())

    expect(mockUpdateNodeData).toHaveBeenCalledWith("list-x", { rows: [[""]] })
  })

  it("handleRunFromHere clears rows before starting", async () => {
    const listNode = makeConnectedListNode()
    const execNode = makeNode("exec", "generate-image")
    mockCollapseExpandedClones.mockReturnValue({
      nodes: [listNode, execNode],
      edges: [],
    })

    const ctx = makeCtx()
    await handleRunFromHere("exec", ctx, "p1", vi.fn().mockResolvedValue(undefined), vi.fn())

    expect(mockUpdateNodeData).toHaveBeenCalledWith("list-x", { rows: [[""]] })
  })
})

// ---------------------------------------------------------------------------
// resetNodeAccumulation
// ---------------------------------------------------------------------------

describe("resetNodeAccumulation", () => {
  function makeNodeWithAccumulation(): WorkflowNode {
    // Use generate-image because the test-file mock whitelists only a small
    // set of node types for isExecutableNode. The accumulation logic is
    // type-agnostic: the same clearing applies to every executable node
    // (extract-field, filter-list, etc. in production).
    return nodeOf("ef", "generate-image", {
      label: "Generator",
      // Accumulated history from two prior runs — the root cause of the
      // downstream list display growing across runs.
      generatedResults: [
        { url: "run2-a", jobId: "j2", timestamp: "t2" },
        { url: "run2-b", jobId: "j2", timestamp: "t2" },
        { url: "run1-a", jobId: "j1", timestamp: "t1" },
        { url: "run1-b", jobId: "j1", timestamp: "t1" },
      ],
      activeResultIndex: 0,
      __listResults: ["run2-a", "run2-b"],
      __listTotal: 2,
      __listCompleted: 2,
      __listInputs: ["in-a", "in-b"],
      listResults: ["run2-a", "run2-b"],
    })
  }

  it("empties generatedResults and resets activeResultIndex on an executable node", () => {
    const ef = makeNodeWithAccumulation()

    resetNodeAccumulation([ef])

    expect(mockUpdateNodeData).toHaveBeenCalledTimes(1)
    const [id, patch] = mockUpdateNodeData.mock.calls[0]
    expect(id).toBe("ef")
    expect(patch.generatedResults).toEqual([])
    // activeResultIndex already 0 in the fixture — skipped as a no-op write.
    expect("activeResultIndex" in patch).toBe(false)
  })

  it("resets non-zero activeResultIndex", () => {
    const node: WorkflowNode = nodeOf("n", "generate-image", {
      generatedResults: [{ url: "a", jobId: "j1", timestamp: "t" }, { url: "b", jobId: "j2", timestamp: "t" }],
      activeResultIndex: 1,
    })

    resetNodeAccumulation([node])

    const patch = mockUpdateNodeData.mock.calls[0][1]
    expect(patch.activeResultIndex).toBe(0)
    expect(patch.generatedResults).toEqual([])
  })

  it("leaves UGC Clip's Re-render marks at a run's start: a mark goes when a run renders its clip", () => {
    const node: WorkflowNode = nodeOf("n", "ugc-clip", { rerender: { "2": 1 }, rerenderPending: { "2": true } })

    resetNodeAccumulation([node], { preserveHistory: true })

    // Nothing of the clip's is reset: neither the marks nor the presses.
    expect(mockUpdateNodeData.mock.calls.every(([, patch]) => !("rerenderPending" in patch) && !("rerender" in patch))).toBe(true)
  })

  it("clears all listResults-style accumulation fields", () => {
    const ef = makeNodeWithAccumulation()

    resetNodeAccumulation([ef])

    const patch = mockUpdateNodeData.mock.calls[0][1]
    expect(patch.__listResults).toBeUndefined()
    expect(patch.__listTotal).toBeUndefined()
    expect(patch.__listCompleted).toBeUndefined()
    expect(patch.__listInputs).toBeUndefined()
    expect(patch.listResults).toBeUndefined()
  })

  it("skips source nodes entirely (text-prompt, upload-*, triggers, list, loop)", () => {
    const textPrompt: WorkflowNode = nodeOf("tp", "text-prompt", { text: "hello", generatedResults: [{ text: "stale" }] })
    const listNode: WorkflowNode = nodeOf("ln", "list", { rows: [["a"]], generatedResults: [{ text: "stale" }] })

    resetNodeAccumulation([textPrompt, listNode])

    // Source types must be preserved — isExecutableNode filter drops them.
    expect(mockUpdateNodeData).not.toHaveBeenCalled()
  })

  it("skips nodes with no accumulation fields set (no pointless store write)", () => {
    const freshNode: WorkflowNode = nodeOf("fresh", "generate-image", { label: "Fresh" })

    resetNodeAccumulation([freshNode])

    expect(mockUpdateNodeData).not.toHaveBeenCalled()
  })

  it("only patches fields that are currently set, leaves others untouched", () => {
    const partial: WorkflowNode = nodeOf("p", "generate-image", {
      label: "Partial",
      generatedResults: [{ url: "img-a", jobId: "j1", timestamp: "t" }],
      // __listResults, listResults, activeResultIndex not set
    })

    resetNodeAccumulation([partial])

    const patch = mockUpdateNodeData.mock.calls[0][1]
    expect(patch.generatedResults).toEqual([])
    expect("__listResults" in patch).toBe(false)
    expect("listResults" in patch).toBe(false)
    expect("activeResultIndex" in patch).toBe(false)
  })

  it("skips already-empty generatedResults to avoid no-op writes", () => {
    const emptyGen: WorkflowNode = nodeOf("eg", "generate-image", { generatedResults: [] })

    resetNodeAccumulation([emptyGen])

    expect(mockUpdateNodeData).not.toHaveBeenCalled()
  })

  it("runs across a mixed batch of nodes", () => {
    const execA = makeNodeWithAccumulation()
    const textPrompt: WorkflowNode = nodeOf("tp", "text-prompt", { text: "x" })
    const execB: WorkflowNode = nodeOf("img", "image-to-video", { generatedResults: [{ url: "old", jobId: "j-old", timestamp: "t" }] })

    resetNodeAccumulation([execA, textPrompt, execB])

    expect(mockUpdateNodeData).toHaveBeenCalledTimes(2)
    const patchedIds = mockUpdateNodeData.mock.calls.map((c) => c[0])
    expect(patchedIds).toEqual(expect.arrayContaining(["ef", "img"]))
    expect(patchedIds).not.toContain("tp")
  })
})

// ---------------------------------------------------------------------------
// Run handlers — resetNodeAccumulation integration
// ---------------------------------------------------------------------------

describe("run handlers reset accumulation at execution start", () => {
  function makeAccumulatedExecNode(id: string, type: SceneNodeType = "generate-image", extras: Record<string, unknown> = {}): WorkflowNode {
    return workflowNode(id, type, {
      label: type,
      generatedResults: [{ url: "prior-run-1", jobId: "j1" }, { url: "prior-run-2", jobId: "j2" }],
      activeResultIndex: 1,
      ...extras,
    })
  }

  it("handleRun preserves generatedResults on every executable node (Execute-All must not wipe history)", async () => {
    // Regression: Execute-All used to clear generatedResults then save the
    // empty state; an Execute-All→Stop left nodes permanently empty (only the
    // stale generatedImageUrl survived). Whole-workflow runs now preserve
    // history like per-node / run-from-here — new takes prepend, old ones stay.
    const execA = makeAccumulatedExecNode("a", "generate-image")
    const execB = makeAccumulatedExecNode("b", "image-to-video")
    mockCollapseExpandedClones.mockReturnValue({
      nodes: [execA, execB],
      edges: [],
    })

    const ctx = makeCtx()
    await handleRun(ctx, "p1", "wf-1", vi.fn().mockResolvedValue(undefined), vi.fn())

    const generatedResultPatches = mockUpdateNodeData.mock.calls
      .filter((c) => c[1]?.generatedResults !== undefined)
      .map((c) => c[0])
    expect(generatedResultPatches).not.toContain("a")
    expect(generatedResultPatches).not.toContain("b")
  })

  it("handleRunSingleNode preserves generatedResults on the target node (history kept across re-runs)", async () => {
    const target = makeAccumulatedExecNode("target", "generate-image", {
      __listResults: ["stale-a", "stale-b"],
      __listTotal: 2,
      __listCompleted: 2,
    })
    const sibling = makeAccumulatedExecNode("sibling", "generate-image")
    mockNodes.splice(0, mockNodes.length, target, sibling)

    const ctx = makeCtx()
    const pollRef = pollIntervals()
    await handleRunSingleNode("target", ctx, "p1", vi.fn().mockResolvedValue(undefined), vi.fn(), pollRef)

    // generatedResults / activeResultIndex preserved on target (history intact).
    const generatedResultPatches = mockUpdateNodeData.mock.calls
      .filter((c) => c[1]?.generatedResults !== undefined)
      .map((c) => c[0])
    expect(generatedResultPatches).toEqual([])

    // But transient list-state fields on the target are still cleared.
    const listStatePatch = mockUpdateNodeData.mock.calls.find(
      (c) => c[0] === "target" && c[1]?.__listResults === undefined && "__listResults" in c[1],
    )
    expect(listStatePatch).toBeDefined()

    // Sibling's data is untouched.
    const siblingPatches = mockUpdateNodeData.mock.calls.filter((c) => c[0] === "sibling")
    expect(siblingPatches).toEqual([])
  })

  it("handleRunSelected preserves generatedResults on selected nodes (history kept)", async () => {
    const selected = { ...makeAccumulatedExecNode("sel", "generate-image"), selected: true }
    const unselected = { ...makeAccumulatedExecNode("unsel", "generate-image"), selected: false }
    mockCollapseExpandedClones.mockReturnValue({
      nodes: [selected, unselected],
      edges: [],
    })

    const ctx = makeCtx()
    await handleRunSelected(ctx, "p1", vi.fn().mockResolvedValue(undefined), vi.fn())

    // Selected node's history is preserved (no generatedResults clear), matching
    // per-node / run-from-here. Unselected nodes are never touched either.
    const patchedIds = mockUpdateNodeData.mock.calls
      .filter((c) => c[1]?.generatedResults !== undefined)
      .map((c) => c[0])
    expect(patchedIds).toEqual([])
  })

  it("handleRunFromHere preserves generatedResults on downstream nodes (history kept)", async () => {
    const upstream = makeAccumulatedExecNode("up", "generate-image")
    const start = makeAccumulatedExecNode("start", "image-to-video")
    const downstream = makeAccumulatedExecNode("down", "text-to-speech")
    mockCollapseExpandedClones.mockReturnValue({
      nodes: [upstream, start, downstream],
      edges: [
        { id: "e1", source: "up", target: "start" },
        { id: "e2", source: "start", target: "down" },
      ],
    })

    const ctx = makeCtx()
    await handleRunFromHere("start", ctx, "p1", vi.fn().mockResolvedValue(undefined), vi.fn())

    // With preserveHistory, generatedResults is NOT cleared on subset nodes —
    // the new run prepends to existing history via syncNodeStatesToStore.
    const patchedIds = mockUpdateNodeData.mock.calls
      .filter((c) => c[1]?.generatedResults !== undefined)
      .map((c) => c[0])
    expect(patchedIds).not.toContain("up")
    expect(patchedIds).not.toContain("start")
    expect(patchedIds).not.toContain("down")
  })
})

// ---------------------------------------------------------------------------
// Run confirmation gate
// ---------------------------------------------------------------------------

describe("run confirmation gate", () => {
  it("refuses linked nodes before confirmation, saves or optimistic run state, including skipConfirm", async () => {
    mockNodes = [nodeOf("linked", "generate-image", { keyframeId: "A" })]
    const confirmRun = vi.fn().mockResolvedValue(true)
    const save = vi.fn()
    await handleRun(makeCtx({ confirmRun }), "p1", "wf-1", save, vi.fn(), undefined, undefined, { skipConfirm: true })
    await handleRunSingleNode("linked", makeCtx({ confirmRun }), "p1", save, vi.fn(), { current: new Set() }, { skipConfirm: true })
    expect(mockToastError).toHaveBeenCalledWith(expect.stringContaining("Studio"))
    expect(confirmRun).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
    expect(mockMarkNodesStatus).not.toHaveBeenCalled()
    expect(mockExecuteNode).not.toHaveBeenCalled()
  })

  it("handleRun (Execute-All) always calls confirmRun; abort on false does nothing", async () => {
    mockNodes = [makeNode("a"), makeNode("b")]
    mockCollapseExpandedClones.mockReturnValue({ nodes: mockNodes, edges: [] })
    const confirmRun = vi.fn().mockResolvedValue(false)
    const ctx = makeCtx({ confirmRun })
    await handleRun(ctx, "p1", "wf-1", vi.fn().mockResolvedValue(undefined), vi.fn())
    expect(confirmRun).toHaveBeenCalledWith(
      expect.objectContaining({ trigger: "all", alwaysConfirm: true, nodeCount: 2 }),
    )
    expect(mockMarkNodesStatus).not.toHaveBeenCalled()
    expect(ctx.save).not.toHaveBeenCalled()
  })

  it("handleRun proceeds (optimistic flip) when confirmRun resolves true", async () => {
    mockNodes = [makeNode("a")]
    mockCollapseExpandedClones.mockReturnValue({ nodes: mockNodes, edges: [] })
    const confirmRun = vi.fn().mockResolvedValue(true)
    await handleRun(makeCtx({ confirmRun }), "p1", "wf-1", vi.fn().mockResolvedValue(undefined), vi.fn())
    expect(confirmRun).toHaveBeenCalled()
    expect(mockMarkNodesStatus).toHaveBeenCalled()
  })

  it("handleRun with skipConfirm bypasses confirmRun", async () => {
    mockNodes = [makeNode("a")]
    mockCollapseExpandedClones.mockReturnValue({ nodes: mockNodes, edges: [] })
    const confirmRun = vi.fn().mockResolvedValue(true)
    await handleRun(makeCtx({ confirmRun }), "p1", "wf-1", vi.fn().mockResolvedValue(undefined), vi.fn(), undefined, undefined, { skipConfirm: true })
    expect(confirmRun).not.toHaveBeenCalled()
  })

  it("handleRunSingleNode confirms only when the estimate exceeds RUN_CONFIRM_CREDITS", async () => {
    mockNodes = [makeNode("n1", "generate-image")]
    mockHasCredits.mockReturnValue(true)
    vi.mocked(getCachedCredits).mockReturnValue(RUN_CONFIRM_CREDITS + 1)
    const confirmRun = vi.fn().mockResolvedValue(false)
    const ctx = makeCtx({ confirmRun })
    await handleRunSingleNode("n1", ctx, "p1", vi.fn().mockResolvedValue(undefined), vi.fn(), pollIntervals())
    expect(confirmRun).toHaveBeenCalledWith(expect.objectContaining({ trigger: "single", alwaysConfirm: false }))
    expect(mockMarkNodesStatus).not.toHaveBeenCalled()
  })

  it("handleRunSingleNode does NOT confirm at exactly RUN_CONFIRM_CREDITS", async () => {
    mockNodes = [makeNode("n1", "generate-image")]
    mockHasCredits.mockReturnValue(true)
    // Boundary, not an arbitrary small number: the gate is `<=`, so the
    // threshold itself must NOT prompt.
    vi.mocked(getCachedCredits).mockReturnValue(RUN_CONFIRM_CREDITS)
    const confirmRun = vi.fn().mockResolvedValue(false)
    await handleRunSingleNode("n1", makeCtx({ confirmRun }), "p1", vi.fn().mockResolvedValue(undefined), vi.fn(), pollIntervals())
    expect(confirmRun).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// The job-policy hold, on the restore poller (the 19th wrapped loop)
// ---------------------------------------------------------------------------

describe("restorePollingForRunningJobs — a held job", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  function restoreOne() {
    restorePollingForRunningJobs(
      [{ nodeId: "n1", jobId: "j1", nodeType: "generate-image" }],
      makeCtx(),
      vi.fn(),
    )
  }

  /** The first patch the poll wrote that set `executionStatus` to `status`; throws when it wrote none. */
  function patchSetting(status: string): Record<string, unknown> {
    const patch = mockUpdateNodeData.mock.calls.map((c) => c[1]).find((p) => p.executionStatus === status)
    if (!patch) throw new Error(`no patch set executionStatus to "${status}"`)
    return patch
  }

  it("paints the overlay flag for a job parked in pending_review and keeps polling", async () => {
    mockNodes = [nodeOf("n1", "generate-image", { label: "generate-image", currentJobId: "j1" })]
    mockGetJobStatusLean.mockResolvedValue({ status: "pending_review" })

    restoreOne()
    await vi.advanceTimersByTimeAsync(3000)

    expect(mockUpdateNodeData).toHaveBeenCalledWith("n1", { jobAwaitingReview: true })
    // Not terminal: no executionStatus write, so the loop is still alive.
    const terminal = mockUpdateNodeData.mock.calls.find(
      (c) => c[1] && "executionStatus" in c[1],
    )
    expect(terminal).toBeUndefined()
  })

  it("clears the flag on the terminal patch when the review REJECTS the job", async () => {
    mockNodes = [nodeOf("n1", "generate-image", { label: "generate-image", currentJobId: "j1" })]
    mockGetJobStatusLean.mockResolvedValue({ status: "failed", error_message: "Blocked by content policy" })

    restoreOne()
    await vi.advanceTimersByTimeAsync(3000)

    const failed = patchSetting("failed")
    expect("jobAwaitingReview" in failed).toBe(true)
    expect(failed.jobAwaitingReview).toBeUndefined()
  })

  it("clears the flag on the terminal patch when the review APPROVES the job", async () => {
    // pending_review -> completed with NO intervening tick is the whole reason
    // the terminal patches must clear the flag rather than relying on a branch.
    mockNodes = [nodeOf("n1", "generate-image", { label: "generate-image", currentJobId: "j1", generatedResults: [] })]
    mockGetJobStatusLean.mockResolvedValue({
      status: "completed",
      output_data: { imageUrl: "https://cdn.example.com/img.png" },
    })

    restoreOne()
    await vi.advanceTimersByTimeAsync(3000)

    const completed = patchSetting("completed")
    expect("jobAwaitingReview" in completed).toBe(true)
    expect(completed.jobAwaitingReview).toBeUndefined()
  })
})
