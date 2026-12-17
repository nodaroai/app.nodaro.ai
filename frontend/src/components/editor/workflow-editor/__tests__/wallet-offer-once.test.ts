import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * A node a deployment's external wallet declined in a server run: the live
 * repaint writes the node as a decline that says nothing leaves it, with what
 * the wallet said beside it for the node's strip (`walletRefusal`, run state
 * a save never keeps), and offers the wallet's next step once per run and
 * node, as a toast's button under the wallet's reason; a reopen writes the
 * node as before, without it; a decline that offers nothing paints as it
 * always did.
 */
const toastError = vi.hoisted(() => vi.fn())
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: toastError, success: vi.fn(), info: vi.fn(), warning: vi.fn() }) }))
vi.mock("@xyflow/react", () => ({
  applyNodeChanges: vi.fn((_c, nodes) => nodes),
  applyEdgeChanges: vi.fn((_c, edges) => edges),
  addEdge: vi.fn((connection, edges) => [...edges, connection]),
}))

import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { applyBackendExecutionState } from "@/hooks/use-workflow-persistence"
import { paintRunStates } from "../run-handlers"
import { offerWalletStepOnce } from "../wallet-offer-once"

const LINK = "https://wallet.example.test/plans"
const ERROR = "Credit reservation failed for generate-image: The shared wallet could not authorize this generation."
const node = () => ({ id: "img", type: "generate-image", position: { x: 0, y: 0 }, data: { label: "Generate Image", executionStatus: "running" } })
const declined = (walletRefusal?: Record<string, unknown>) => ({
  status: "failed",
  error: ERROR,
  errorCode: "external_wallet_denied",
  ...(walletRefusal ? { walletRefusal } : {}),
})
const img = () => useWorkflowStore.getState().nodes.find((n) => n.id === "img")!.data as Record<string, unknown>

beforeEach(() => {
  toastError.mockClear()
  useWorkflowStore.setState({ nodes: [node()] as never, edges: [], isReadOnly: false })
})
afterEach(() => {
  useWorkflowStore.setState({ nodes: [], edges: [] })
  vi.restoreAllMocks()
})

describe("the live run's repaint", () => {
  it("keeps the decline's sentence on the node, what the wallet said beside it, and offers its next step once, the reason after that sentence, with the wallet's link", () => {
    paintRunStates({ img: declined({ reason: "not_in_plan", offer: "upgrade", actionUrl: LINK }) } as never, { runId: "exec-1" })
    expect(img()).toMatchObject({ executionStatus: "failed", errorMessage: ERROR, walletRefusal: { reason: "not_in_plan", offer: "upgrade", actionUrl: LINK } })
    expect(toastError).toHaveBeenCalledTimes(1)
    const [title, options] = toastError.mock.calls[0] as [string, { id: string; description: string; action: { label: string; onClick: () => void } }]
    expect(title).toBe("Failed to start Generate Image")
    expect(options).toMatchObject({ id: "wallet-offer-img", description: `${ERROR} This creation isn't included in your plan.` })
    expect(options.action.label).toBe("Upgrade your plan")
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    options.action.onClick()
    expect(open).toHaveBeenCalledWith(LINK, "_blank", "noopener,noreferrer")

    // A repaint of the same run (its node put back to running by a stale tick) offers nothing again.
    useWorkflowStore.setState({ nodes: [node()] as never })
    paintRunStates({ img: declined({ reason: "not_in_plan", offer: "upgrade", actionUrl: LINK }) } as never, { runId: "exec-1" })
    expect(toastError).toHaveBeenCalledTimes(1)
  })

  it("a reason alone: the node holds it for its strip, and no toast is added (the run's own failure toast speaks)", () => {
    paintRunStates({ img: declined({ reason: "daily_cap" }) } as never, { runId: "exec-2" })
    expect(img()).toMatchObject({ executionStatus: "failed", errorMessage: ERROR, walletRefusal: { reason: "daily_cap" } })
    expect(toastError).not.toHaveBeenCalled()
  })

  it("an offer whose link is not a plain https address offers nothing", () => {
    paintRunStates({ img: declined({ reason: "daily_cap", offer: "upgrade", actionUrl: "http://wallet.example.test/plans" }) } as never, { runId: "exec-3" })
    expect(img().errorMessage).toBe(ERROR)
    expect(img().walletRefusal).toEqual({ reason: "daily_cap" })
    expect(toastError).not.toHaveBeenCalled()
  })

  it("a decline that says nothing paints exactly as before", () => {
    paintRunStates({ img: declined() } as never, { runId: "exec-4" })
    expect(img()).toMatchObject({ executionStatus: "failed", errorMessage: ERROR })
    expect(img()).not.toHaveProperty("walletRefusal")
    expect(toastError).not.toHaveBeenCalled()
  })

  it("a later paint that no wallet declined takes an earlier one's words off the node", () => {
    paintRunStates({ img: declined({ reason: "daily_cap" }) } as never, { runId: "exec-7" })
    useWorkflowStore.setState({ nodes: [{ ...node(), data: { ...img(), executionStatus: "running" } }] as never })
    paintRunStates({ img: { status: "failed", error: "boom" } } as never, { runId: "exec-8" })
    expect(img()).toMatchObject({ executionStatus: "failed", errorMessage: "boom" })
    expect(img().walletRefusal).toBeUndefined()
  })
})

describe("offerWalletStepOnce", () => {
  const state = declined({ offer: "enable_payg", actionUrl: LINK })
  it("offers once per run, whichever node, again for another run", () => {
    offerWalletStepOnce(node(), state, "run-x")
    offerWalletStepOnce({ ...node(), id: "img-2" }, state, "run-x")
    expect(toastError).toHaveBeenCalledTimes(1)
    toastError.mockClear()
  })

  it("offers nothing when the paint names no run: a repaint never pops it again", () => {
    offerWalletStepOnce(node(), state, undefined)
    offerWalletStepOnce(node(), state, undefined)
    expect(toastError).not.toHaveBeenCalled()
  })

  it("offers once per run and node, again for another run", () => {
    offerWalletStepOnce(node(), state, "run-a")
    offerWalletStepOnce(node(), state, "run-a")
    expect(toastError).toHaveBeenCalledTimes(1)
    offerWalletStepOnce(node(), state, "run-b")
    expect(toastError).toHaveBeenCalledTimes(2)
    // With an offer but no reason, the node's own error is the description.
    expect((toastError.mock.calls[0] as [string, { description: string }])[1].description).toBe(ERROR)
  })

  it("offers nothing beside another code", () => {
    offerWalletStepOnce(node(), { ...state, errorCode: "insufficient_credits" }, "run-c")
    expect(toastError).not.toHaveBeenCalled()
  })
})

describe("a reopen of that run", () => {
  it("lands the node as a decline that says nothing, and says nothing (the reason and the offer were the live run's)", () => {
    const [landed] = applyBackendExecutionState([node()] as never, { img: declined({ reason: "payg_payment", offer: "enable_payg", actionUrl: LINK }) } as never, { runId: "exec-5" })
    const [plain] = applyBackendExecutionState([node()] as never, { img: declined() } as never, { runId: "exec-5" })
    expect(landed!.data).toMatchObject({ executionStatus: "failed", errorMessage: ERROR })
    expect(landed!.data).toEqual(plain!.data)
    expect(toastError).not.toHaveBeenCalled()
  })
})
