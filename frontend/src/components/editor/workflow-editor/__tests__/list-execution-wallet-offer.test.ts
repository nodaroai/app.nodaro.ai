/**
 * A node run over a list holds every item's toast. An item a deployment's
 * external wallet declined offering a next step, or saying why, is told ONCE,
 * as the batch ends. A batch that completed says, as a server run does, that
 * some of its items did not run, with the wallet's reason and its step as the
 * action; one that failed says the node failed, the refusal's sentence under
 * it and the wallet's reason after it, its step as the action. A batch that failed
 * says the reason on its node too (`walletRefusal`, its strip), as a failed
 * single run does. A decline that says nothing, and every other failure, show
 * no toast, exactly as before.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const mockUpdateNodeData = vi.fn()
let mockNodes: WorkflowNode[] = []
const mockExecuteNode = vi.fn()
const mockToastError = vi.fn()
const mockToastWarning = vi.fn()
const mockToastInfo = vi.fn()

vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: {
    getState: () => ({ updateNodeData: mockUpdateNodeData, nodes: mockNodes, edges: [] }),
    setState: vi.fn(),
  },
}))
vi.mock("../execute-node", () => ({
  executeNode: (...args: unknown[]) => mockExecuteNode(...args),
}))
vi.mock("../list-fan-out-width", () => ({ listFanOutWidth: () => 12 }))
vi.mock("sonner", () => ({
  toast: {
    error: (...args: unknown[]) => mockToastError(...args),
    warning: (...args: unknown[]) => mockToastWarning(...args),
    success: vi.fn(),
    info: (...args: unknown[]) => mockToastInfo(...args),
  },
}))

import { executeNodeForList } from "../list-execution"
import { guardedToast } from "../poll-job"
import { offerNodeWalletStep } from "../node-wallet-offer"
import { offerPartWalletStepOnce } from "../wallet-offer-once"
import { localizeJobLabel } from "../job-label"
import type { WorkflowNode } from "@/types/nodes"
import { nodeOf } from "@/test-utils/typed-mocks"
import { executionContext } from "@/test-utils/typed-mocks-workflow-editor"
import { tx } from "@/lib/i18n"

const OFFER = { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example/upgrade" } as const
/** The message of a decline that says nothing: what a declined call throws, whatever the wallet said. */
const DENIED = "The shared wallet could not authorize this generation."
/** An item's start refused as the request client throws it (throwApiError): that message, the refusal on the error. */
const declined = (walletRefusal: Record<string, string>, message = DENIED) =>
  Object.assign(new Error(message), { code: "external_wallet_denied", walletRefusal })
/** The toast's words: the refusal's sentence, then the wallet's reason. */
const saidWith = (reasonKey: Parameters<typeof tx>[0]) => `${DENIED} ${tx(reasonKey)}`
/** The title of a batch that completed with some items the wallet declined, as a server run says it. */
const PARTLY = () => tx("nodeRun.partlyNotRun", { label: localizeJobLabel("Gen Image") })
type ToastOptions = { description?: string; action?: { label: string }; duration?: number }

const patches = (): Record<string, unknown>[] =>
  mockUpdateNodeData.mock.calls.flatMap((call) => (call[1] !== null && typeof call[1] === "object" ? [call[1] as Record<string, unknown>] : []))
const patchWhere = (match: Record<string, unknown>) =>
  patches().find((p) => Object.entries(match).every(([key, value]) => p[key] === value))

async function runOver(items: string[], outcome: (i: number) => Promise<string>) {
  mockExecuteNode.mockImplementation((_node: unknown, _ctx: unknown, _prompt: unknown, _url: unknown, i: number) => outcome(i))
  await executeNodeForList(mockNodes[0]!, items, executionContext())
}

beforeEach(() => {
  vi.clearAllMocks()
  // A case's own toast behaviour (the hold probe) never carries into the next.
  mockToastError.mockReset()
  mockNodes = [nodeOf("n1", "generate-image", { label: "Gen Image" })]
})

describe("executeNodeForList — a deployment wallet's decline among the items", () => {
  it("a batch that completed offers the wallet's step once it ends, as a server run's warning with the wallet's reason", async () => {
    // A held toast is dropped: a probe sent while the offer is shown passes only once the hold is released.
    mockToastWarning.mockImplementationOnce(() => guardedToast.info("probe"))
    await runOver(["a", "b", "c"], async (i) => {
      if (i === 1) throw declined(OFFER)
      return `https://cdn.test/${i}.png`
    })
    expect(mockToastError).not.toHaveBeenCalled()
    expect(mockToastWarning).toHaveBeenCalledTimes(1)
    const [title, options] = mockToastWarning.mock.calls[0] as [string, ToastOptions]
    expect(title).toBe(PARTLY())
    expect(options.description).toBe(tx("apiErr.reason.walletDailyCap"))
    expect(options.action?.label).toBe(tx("apiErr.walletOffer.upgrade"))
    // Shown after the hold is released, never under it.
    expect(mockToastInfo).toHaveBeenCalledWith("probe")
  })

  it("a batch that failed offers the step under the node's failure, its reason after the refusal's sentence", async () => {
    await runOver(["a", "b"], async () => {
      throw declined(OFFER)
    })
    expect(mockToastWarning).not.toHaveBeenCalled()
    expect(mockToastError).toHaveBeenCalledTimes(1)
    const [title, options] = mockToastError.mock.calls[0] as [string, ToastOptions]
    expect(title).toBe(tx("nodeRun.failed", { label: localizeJobLabel("Gen Image") }))
    expect(options.description).toBe(saidWith("apiErr.reason.walletDailyCap"))
    expect(options.action?.label).toBe(tx("apiErr.walletOffer.upgrade"))
  })

  it("offers it once however many items the wallet declined", async () => {
    await runOver(["a", "b", "c"], async () => {
      throw declined(OFFER)
    })
    expect(mockToastError).toHaveBeenCalledTimes(1)
  })

  it("never offers twice for one batch: an item's own offer is held, and the batch's is made once", async () => {
    let batchRunId: string | undefined
    mockExecuteNode.mockImplementation(async (node: WorkflowNode, _ctx: unknown, _prompt: unknown, _url: unknown, i: number, runId: string) => {
      batchRunId = runId
      // An item that delivered with part of its work declined offers under the batch's run: held.
      if (i === 0) {
        offerPartWalletStepOnce(node, OFFER, runId)
        return "https://cdn.test/0.png"
      }
      throw declined(OFFER)
    })
    await executeNodeForList(mockNodes[0]!, ["a", "b"], executionContext())
    // The batch completed: its one toast is the warning that some items did not run.
    expect(mockToastWarning).toHaveBeenCalledTimes(1)
    expect(mockToastError).not.toHaveBeenCalled()
    // The batch's offer was made: another offer for it shows nothing.
    offerNodeWalletStep(mockNodes[0]!, declined(OFFER), batchRunId)
    offerPartWalletStepOnce(mockNodes[0]!, OFFER, batchRunId)
    expect(mockToastWarning).toHaveBeenCalledTimes(1)
    expect(mockToastError).not.toHaveBeenCalled()
  })

  it("a node's offer that names no run is made as before, each time", () => {
    offerNodeWalletStep(mockNodes[0]!, declined(OFFER))
    offerNodeWalletStep(mockNodes[0]!, declined(OFFER))
    expect(mockToastError).toHaveBeenCalledTimes(2)
  })

  it("a step with no reason is still offered under the warning", async () => {
    await runOver(["a", "b"], async (i) => {
      if (i === 0) throw declined({ offer: "enable_payg", actionUrl: "https://wallet.example/payg" }, "The shared wallet could not authorize this generation.")
      return "https://cdn.test/1.png"
    })
    expect(mockToastError).not.toHaveBeenCalled()
    expect(mockToastWarning).toHaveBeenCalledTimes(1)
    const [title, options] = mockToastWarning.mock.calls[0] as [string, ToastOptions]
    expect(title).toBe(PARTLY())
    expect(options.description).toBeUndefined()
    expect(options.action?.label).toBe(tx("apiErr.walletOffer.enablePayg"))
  })

  it("a batch that completed with a decline that offers no step but says why warns once, with no button: the items' own toasts were held", async () => {
    await runOver(["a", "b"], async (i) => {
      if (i === 0) throw declined({ reason: "payg_cap" })
      return "https://cdn.test/1.png"
    })
    expect(mockToastError).not.toHaveBeenCalled()
    expect(mockToastWarning).toHaveBeenCalledTimes(1)
    const [title, options] = mockToastWarning.mock.calls[0] as [string, ToastOptions]
    expect(title).toBe(PARTLY())
    expect(options.description).toBe(tx("apiErr.reason.walletPaygCap"))
    expect(options.action).toBeUndefined()
    expect(options.duration).toBeUndefined()
  })

  it("tells the item that offers a step, though another said only why before it", async () => {
    await runOver(["a", "b", "c"], async (i) => {
      if (i === 0) throw declined({ reason: "payg_cap" })
      if (i === 1) throw declined(OFFER)
      return "https://cdn.test/2.png"
    })
    expect(mockToastWarning).toHaveBeenCalledTimes(1)
    const options = mockToastWarning.mock.calls[0]?.[1] as ToastOptions
    expect(options.description).toBe(tx("apiErr.reason.walletDailyCap"))
    expect(options.action?.label).toBe(tx("apiErr.walletOffer.upgrade"))
  })

  it("a batch that failed says the wallet's reason on its node, from its first declined row that says why", async () => {
    await runOver(["a", "b"], async (i) => {
      if (i === 0) throw declined({ offer: "enable_payg", actionUrl: "https://wallet.example/payg" })
      throw declined({ reason: "insufficient_funds" })
    })
    expect(patchWhere({ __listRunning: false })).toMatchObject({ executionStatus: "failed", walletRefusal: { reason: "insufficient_funds" } })
  })

  it("a batch that failed with a reason and no offer says it on its node, and in its one toast", async () => {
    await runOver(["a", "b"], async () => {
      throw declined({ reason: "daily_cap" })
    })
    expect(patchWhere({ __listRunning: false })).toMatchObject({ executionStatus: "failed", walletRefusal: { reason: "daily_cap" } })
    expect(mockToastError).toHaveBeenCalledTimes(1)
    expect((mockToastError.mock.calls[0]?.[1] as { description?: string }).description).toBe(saidWith("apiErr.reason.walletDailyCap"))
  })

  it("a batch that completed holds no refusal on its node, and takes away one an item's poll wrote there", async () => {
    await runOver(["a", "b"], async (i) => {
      if (i === 0) throw declined({ reason: "daily_cap" })
      return "https://cdn.test/1.png"
    })
    const end = patchWhere({ __listRunning: false })
    expect(end).toMatchObject({ executionStatus: "completed" })
    expect(end).not.toHaveProperty("walletRefusal")

    vi.clearAllMocks()
    mockNodes = [nodeOf("n1", "generate-image", { label: "Gen Image", walletRefusal: { reason: "daily_cap" } })]
    await runOver(["a", "b"], async (i) => {
      if (i === 0) throw declined({ reason: "daily_cap" })
      return "https://cdn.test/1.png"
    })
    expect(patchWhere({ __listRunning: false })).toHaveProperty("walletRefusal", undefined)
  })

  it("a batch that failed for any other reason holds no refusal on its node", async () => {
    await runOver(["a"], async () => {
      throw new Error("Provider timed out")
    })
    const end = patchWhere({ __listRunning: false })
    expect(end).toMatchObject({ executionStatus: "failed" })
    expect(end).not.toHaveProperty("walletRefusal")
  })

  it("keeps each declined item's words on its row, so its hole says why", async () => {
    await runOver(["a", "b", "c"], async (i) => {
      if (i === 1) throw declined({ reason: "payg_cap" })
      return `https://cdn.test/${i}.png`
    })
    // The batch's end, the write that closes its window.
    expect(patchWhere({ __listRunning: false })).toMatchObject({ __listWalletRefusals: [null, { reason: "payg_cap" }, null] })
  })

  it("a batch with no declined item writes no refusal key, and empties an earlier batch's", async () => {
    await runOver(["a", "b"], async (i) => {
      if (i === 0) throw new Error("Provider timed out")
      return "https://cdn.test/1.png"
    })
    expect(patches().some((p) => "__listWalletRefusals" in p)).toBe(false)

    vi.clearAllMocks()
    mockNodes = [nodeOf("n1", "generate-image", { label: "Gen Image", __listWalletRefusals: [{ reason: "payg_cap" }] })]
    await runOver(["a"], async () => "https://cdn.test/0.png")
    // The batch's start, the write that opens its window.
    expect(patchWhere({ __listRunning: true })).toHaveProperty("__listWalletRefusals", undefined)
  })

  it.each([
    ["a decline that says nothing", () => Object.assign(new Error(DENIED), { code: "external_wallet_denied" })],
    ["any other failure", () => new Error("Provider timed out")],
  ])("%s shows no toast, exactly as before", async (_what, failure) => {
    await runOver(["a", "b"], async (i) => {
      if (i === 0) throw failure()
      return "https://cdn.test/1.png"
    })
    expect(mockToastError).not.toHaveBeenCalled()
    expect(mockToastWarning).not.toHaveBeenCalled()
  })
})
