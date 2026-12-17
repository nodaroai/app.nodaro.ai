import { describe, it, expect, afterEach, vi } from "vitest"

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>()
  return {
    ...actual,
    getSharedWorkflow: vi.fn(),
    runSharedWorkflow: vi.fn(),
    getSharedExecutionStatus: vi.fn(),
  }
})

import { usePresentationStore } from "../use-presentation-store"
import { getSharedWorkflow, runSharedWorkflow } from "@/lib/api"

afterEach(() => {
  usePresentationStore.setState({
    workflowId: null,
    workflowName: "",
    nodes: [],
    edges: [],
    shareToken: null,
    isOwner: false,
    executionStatus: "idle",
    errorMessage: null,
    walletRefusal: undefined,
  })
  vi.clearAllMocks()
})

describe("usePresentationStore.loadSharedWorkflow — loop→list migration", () => {
  it("migrates legacy loop nodes to list (single-column) on load", async () => {
    vi.mocked(getSharedWorkflow).mockResolvedValue({
      workflowId: "wf_1",
      name: "Shared WF",
      nodes: [
        { id: "loop_1", type: "loop", position: { x: 0, y: 0 }, data: { columns: [{ id: "c1", name: "Shot", handleId: "col_c1", type: "text" }], rows: [["a"]] } },
      ],
      edges: [],
      isOwner: false,
    } as never)

    await usePresentationStore.getState().loadSharedWorkflow("tok")

    const nodes = usePresentationStore.getState().nodes
    expect(nodes[0].type).toBe("list")
    expect(usePresentationStore.getState().executionStatus).toBe("idle")
  })

  it("preserves a multi-column loop's columns/rows when migrating to list", async () => {
    vi.mocked(getSharedWorkflow).mockResolvedValue({
      workflowId: "wf_2",
      name: "Shared WF 2",
      nodes: [
        {
          id: "loop_multi",
          type: "loop",
          position: { x: 0, y: 0 },
          data: {
            columns: [
              { id: "c1", name: "Name", handleId: "col_c1", type: "text" },
              { id: "c2", name: "Face", handleId: "col_c2", type: "image-url" },
            ],
            rows: [["Ana", "u1"], ["Bo", "u2"]],
          },
        },
      ],
      edges: [{ id: "e1", source: "loop_multi", target: "x" }],
      isOwner: true,
    } as never)

    await usePresentationStore.getState().loadSharedWorkflow("tok2")

    const node = usePresentationStore.getState().nodes[0]
    expect(node.type).toBe("list")
    const data = node.data as Record<string, unknown>
    // All columns survive — a former multi-column loop must not lose columns 2+
    expect((data.columns as unknown[]).length).toBe(2)
    expect(data.rows).toEqual([["Ana", "u1"], ["Bo", "u2"]])
    // Edges untouched
    expect(usePresentationStore.getState().edges).toEqual([{ id: "e1", source: "loop_multi", target: "x" }])
  })

  it("leaves an already-canonical list and unrelated nodes alone", async () => {
    vi.mocked(getSharedWorkflow).mockResolvedValue({
      workflowId: "wf_3",
      name: "Shared WF 3",
      nodes: [
        { id: "tp", type: "text-prompt", position: { x: 0, y: 0 }, data: { text: "hi" } },
        { id: "list_1", type: "list", position: { x: 0, y: 0 }, data: { columns: [{ id: "c1", name: "Items", handleId: "col_c1", type: "text" }], rows: [["x"]] } },
      ],
      edges: [],
      isOwner: false,
    } as never)

    await usePresentationStore.getState().loadSharedWorkflow("tok3")

    const nodes = usePresentationStore.getState().nodes
    expect(nodes.find((n) => n.id === "tp")!.type).toBe("text-prompt")
    expect(nodes.find((n) => n.id === "list_1")!.type).toBe("list")
  })
})

describe("usePresentationStore.loadSharedWorkflow — the seeded figure's estimate flag (Task 12)", () => {
  it("carries estimatedCostIsEstimate from the server, false when absent", async () => {
    vi.mocked(getSharedWorkflow).mockResolvedValue({ workflowId: "wf", name: "W", nodes: [], edges: [], isOwner: false, estimatedCost: 6, estimatedCostIsEstimate: true } as never)
    await usePresentationStore.getState().loadSharedWorkflow("tok-est")
    expect(usePresentationStore.getState()).toMatchObject({ estimatedCost: 6, estimatedCostIsEstimate: true })
    usePresentationStore.setState({ executionStatus: "idle" })
    vi.mocked(getSharedWorkflow).mockResolvedValue({ workflowId: "wf", name: "W", nodes: [], edges: [], isOwner: false, estimatedCost: 11 } as never)
    await usePresentationStore.getState().loadSharedWorkflow("tok-fixed")
    expect(usePresentationStore.getState()).toMatchObject({ estimatedCost: 11, estimatedCostIsEstimate: false, estimatedCostUnpriced: null })
  })

  it("R51: an unpriced run renders with no figure (0) and keeps why", async () => {
    const message = 'The model "x-model" has no price yet, so it cannot be run. Choose another model.'
    usePresentationStore.setState({ executionStatus: "idle" })
    vi.mocked(getSharedWorkflow).mockResolvedValue({
      workflowId: "wf", name: "W", nodes: [], edges: [], isOwner: false,
      estimatedCostUnpriced: { reason: "llm_model_unpriced", modelId: "x-model", message },
    } as never)
    await usePresentationStore.getState().loadSharedWorkflow("tok-unpriced")
    expect(usePresentationStore.getState()).toMatchObject({
      estimatedCost: 0,
      estimatedCostIsEstimate: false,
      estimatedCostUnpriced: { reason: "llm_model_unpriced", modelId: "x-model", message },
      executionStatus: "idle",
    })
  })

  it("a routed video node its route cannot take: the page loads (never failed), with no figure (0), and keeps why", async () => {
    const message = "This size or length is not offered on this model right now. Try another resolution, length or model."
    usePresentationStore.setState({ executionStatus: "idle" })
    vi.mocked(getSharedWorkflow).mockResolvedValue({
      workflowId: "wf", name: "W", nodes: [], edges: [], isOwner: false,
      estimatedCostUnpriced: { reason: "route_cannot_take_request", refusal: "size_or_length", identifier: "seedance-2-5:auto:720p", message },
    } as never)
    await usePresentationStore.getState().loadSharedWorkflow("tok-routed")
    expect(usePresentationStore.getState()).toMatchObject({
      workflowId: "wf",
      estimatedCost: 0,
      estimatedCostUnpriced: { reason: "route_cannot_take_request", message },
      executionStatus: "idle",
      errorMessage: null,
    })
  })
})

describe("usePresentationStore.run — a start a deployment's wallet declined", () => {
  const REFUSAL = { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" }
  const DENIED = "The shared wallet could not authorize this generation."

  it("keeps the start's message, and what the wallet said beside it for the page's notice", async () => {
    vi.mocked(runSharedWorkflow).mockRejectedValueOnce(Object.assign(new Error(DENIED), { code: "external_wallet_denied", walletRefusal: REFUSAL }))
    usePresentationStore.setState({ shareToken: "tok" })
    await usePresentationStore.getState().run()
    const state = usePresentationStore.getState()
    expect(state.executionStatus).toBe("failed")
    expect(state.errorMessage).toBe(DENIED)
    expect(state.walletRefusal).toEqual(REFUSAL)
  })

  it("any other failed start keeps no refusal, and a new run or load forgets an earlier one", async () => {
    vi.mocked(runSharedWorkflow).mockRejectedValueOnce(new Error("Server error"))
    usePresentationStore.setState({ shareToken: "tok", walletRefusal: REFUSAL } as never)
    await usePresentationStore.getState().run()
    expect(usePresentationStore.getState().walletRefusal).toBeUndefined()

    usePresentationStore.setState({ walletRefusal: REFUSAL } as never)
    vi.mocked(getSharedWorkflow).mockRejectedValueOnce(new Error("Not found"))
    await usePresentationStore.getState().loadSharedWorkflow("tok")
    expect(usePresentationStore.getState().executionStatus).toBe("failed")
    expect(usePresentationStore.getState().walletRefusal).toBeUndefined()
  })

  const declineStart = async () => {
    vi.mocked(runSharedWorkflow).mockRejectedValueOnce(Object.assign(new Error(DENIED), { code: "external_wallet_denied", walletRefusal: REFUSAL }))
    usePresentationStore.setState({ shareToken: "tok" })
    await usePresentationStore.getState().run()
    expect(usePresentationStore.getState().walletRefusal).toEqual(REFUSAL)
  }

  it("an app runner opened after a shared run's declined start shows no refusal under its own failure", async () => {
    await declineStart()
    // The app runner's slot reset (use-run-slots), which names no refusal.
    usePresentationStore.setState({ inputValues: {}, nodeStates: {}, executionStatus: "idle", completedNodes: 0, totalNodes: 0, errorMessage: null })
    expect(usePresentationStore.getState().walletRefusal).toBeUndefined()
    // Its run then fails on a provider error.
    usePresentationStore.setState({ executionStatus: "failed", errorMessage: "Provider timed out" })
    expect(usePresentationStore.getState().walletRefusal).toBeUndefined()
  })

  it("a write that leaves the run as it is keeps the refusal; one that spreads the state over a new status drops it", async () => {
    await declineStart()
    usePresentationStore.setState((prev) => ({ presentationSettings: { ...prev.presentationSettings, hiddenNodes: [] } }))
    expect(usePresentationStore.getState().walletRefusal).toEqual(REFUSAL)
    usePresentationStore.setState({ executionStatus: "failed", errorMessage: DENIED })
    expect(usePresentationStore.getState().walletRefusal).toEqual(REFUSAL)
    usePresentationStore.setState((prev) => ({ ...prev, executionStatus: "running" }))
    expect(usePresentationStore.getState().walletRefusal).toBeUndefined()
  })
})
