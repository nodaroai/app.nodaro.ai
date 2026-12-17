/**
 * A Component whose run a deployment's external wallet declined: its start
 * (the API's 402) or a step of its inner run (the wrapper job's credits hint).
 * The node keeps the decline's own sentence, as for a decline that says
 * nothing; a decline that offers a next step is offered in one toast, the only
 * toast a component's failure makes, which says the decline's sentence and the
 * wallet's reason after it. A
 * decline that offers nothing, one that says nothing, and any other failure
 * read and toast exactly as before (no toast).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const mockNodes: Array<{ id: string; type?: string; data: Record<string, unknown> }> = []
const mockUpdateNodeData = vi.fn((id: string, patch: Record<string, unknown>) => {
  const node = mockNodes.find((n) => n.id === id)
  if (node) node.data = { ...node.data, ...patch }
})
const mockGetJobStatusLean = vi.fn()
const mockExecuteComponent = vi.fn()
const mockToastError = vi.fn()

vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: {
    getState: () => ({ nodes: mockNodes, updateNodeData: mockUpdateNodeData, workflowId: "w1" }),
  },
}))
vi.mock("@/lib/api", () => ({
  executeComponent: (...args: unknown[]) => mockExecuteComponent(...args),
  getJobStatusLean: (...args: unknown[]) => mockGetJobStatusLean(...args),
  cancelJob: vi.fn().mockResolvedValue({}),
  getExecutionEstimate: vi.fn(),
}))
vi.mock("../component-wait", () => ({
  ComponentWaitDeadline: class {
    async reached() {
      return false
    }
  },
}))
vi.mock("sonner", () => ({
  toast: { error: (...args: unknown[]) => mockToastError(...args), success: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

import { executeComponent } from "../component-executor"
import { localizeJobLabel } from "../job-label"
import type { ExecutionContext } from "../types"
import type { WorkflowNode } from "@/types/nodes"
import { tx } from "@/lib/i18n"

const ctx = { isWorkflowStale: () => false } as unknown as ExecutionContext
const DENIED = "The shared wallet could not authorize this generation."
const HINT_WITH_OFFER = { kind: "credits", code: "external_wallet_denied", reason: "insufficient_funds", offer: "enable_payg", actionUrl: "https://wallet.example/payg" }

function componentNode(): WorkflowNode {
  const node = {
    id: "c1",
    type: "component",
    position: { x: 0, y: 0 },
    data: { label: "Brand Kit", appSlug: "my-app", componentMetadata: { inputs: [], outputs: [{ id: "out", type: "image" }], exposedSettings: [] } },
  }
  mockNodes.push(node as never)
  return node as unknown as WorkflowNode
}

async function runFailing(): Promise<unknown> {
  const run = executeComponent(componentNode(), {} as never, ctx)
  const settled = run.then(
    () => {
      throw new Error("the component was expected to fail")
    },
    (err: unknown) => err,
  )
  await vi.advanceTimersByTimeAsync(10_000)
  return settled
}

beforeEach(() => {
  vi.useFakeTimers()
  mockNodes.length = 0
  vi.clearAllMocks()
  mockExecuteComponent.mockResolvedValue({ jobId: "j1" })
})
afterEach(() => {
  vi.useRealTimers()
})

describe("executeComponent — a step of its run a deployment's wallet declined (the wrapper job's credits hint)", () => {
  it("keeps the decline's sentence on the node, and offers its step once with the wallet's reason after that sentence", async () => {
    mockGetJobStatusLean.mockResolvedValue({ status: "failed", error_message: DENIED, error_hint: HINT_WITH_OFFER })
    const err = await runFailing()
    expect((err as Error).message).toBe(DENIED)
    expect(mockNodes[0]!.data.errorMessage).toBe(DENIED)
    expect(mockToastError).toHaveBeenCalledTimes(1)
    const [title, options] = mockToastError.mock.calls[0] as [string, { description?: string; action?: { label: string } }]
    expect(title).toBe(tx("nodeRun.failed", { label: localizeJobLabel("Brand Kit") }))
    expect(options.description).toBe(`${DENIED} ${tx("apiErr.reason.walletInsufficientFunds")}`)
    expect(options.action?.label).toBe(tx("apiErr.walletOffer.enablePayg"))
  })

  it.each([
    ["a hint that says nothing", { kind: "credits", code: "external_wallet_denied" }],
    ["a reason with no step", { kind: "credits", code: "external_wallet_denied", reason: "daily_cap" }],
    ["no hint", undefined],
  ])("%s: no toast, the node's text as before", async (_what, hint) => {
    mockGetJobStatusLean.mockResolvedValue({ status: "failed", error_message: DENIED, ...(hint ? { error_hint: hint } : {}) })
    const err = await runFailing()
    expect((err as Error).message).toBe(DENIED)
    expect(mockNodes[0]!.data.errorMessage).toBe(DENIED)
    expect(mockToastError).not.toHaveBeenCalled()
  })
})

describe("executeComponent — its start a deployment's wallet declined (the API's 402)", () => {
  // As throwApiError throws it: the message of a decline that says nothing, the refusal beside it.
  const refused = (walletRefusal?: Record<string, string>) =>
    Object.assign(new Error(DENIED), { code: "external_wallet_denied" }, walletRefusal ? { walletRefusal } : {})

  it("offers the wallet's step once, its reason after the refusal's own sentence, which the node keeps", async () => {
    mockExecuteComponent.mockRejectedValue(refused({ reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example/upgrade" }))
    await runFailing()
    expect(mockNodes[0]!.data.errorMessage).toBe(DENIED)
    expect(mockToastError).toHaveBeenCalledTimes(1)
    const options = mockToastError.mock.calls[0]![1] as { description?: string; action?: { label: string } }
    expect(options.description).toBe(`${DENIED} ${tx("apiErr.reason.walletDailyCap")}`)
    expect(options.action?.label).toBe(tx("apiErr.walletOffer.upgrade"))
  })

  it.each([
    ["a decline that says nothing", refused()],
    ["a decline with no step", refused({ reason: "daily_cap" })],
    ["any other refusal", new Error("Provider timed out")],
  ])("%s: no toast, exactly as before", async (_what, failure) => {
    mockExecuteComponent.mockRejectedValue(failure)
    await runFailing()
    expect(mockNodes[0]!.data.errorMessage).toBe(failure.message)
    expect(mockToastError).not.toHaveBeenCalled()
  })
})
