import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * A node that completed with part of its work undone because a deployment's
 * external wallet declined it: a list run's items (the server stamps the
 * declined row) and a Clip Pack's clips. The node keeps the wallet's words on
 * the rows it declined, and the step the wallet offers is offered at most once
 * per run, through the same claim a declined node uses. A run the wallet did
 * not decline lands exactly as before.
 */
const toastError = vi.hoisted(() => vi.fn())
const toastWarning = vi.hoisted(() => vi.fn())
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: toastError, success: vi.fn(), info: vi.fn(), warning: toastWarning }) }))
vi.mock("@xyflow/react", () => ({
  applyNodeChanges: vi.fn((_c, nodes) => nodes),
  applyEdgeChanges: vi.fn((_c, edges) => edges),
  addEdge: vi.fn((connection, edges) => [...edges, connection]),
}))

import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { applyBackendExecutionState } from "@/hooks/use-workflow-persistence"
import { paintRunStates } from "../run-handlers"
import { offerPartWalletStepOnce, offerWalletStepOnce } from "../wallet-offer-once"
import { setSuppressToasts } from "../toast-hold"

const LINK = "https://wallet.example.test/plans"
const OFFER = { reason: "daily_cap", offer: "upgrade", actionUrl: LINK } as const
const node = (data: Record<string, unknown> = {}) => ({ id: "img", type: "generate-image", position: { x: 0, y: 0 }, data: { label: "Generate Image", executionStatus: "running", ...data } })
// A state this run executed: it names its job and when it started (a seeded one never does).
const RAN = { jobId: "job-1", startedAt: "2026-12-16T10:00:00.000Z", completedAt: "2026-12-16T10:01:00.000Z" }
const listRun = (stamps: ReadonlyArray<Record<string, unknown>>) => ({
  status: "completed",
  ...RAN,
  // Three items, the second one a hole.
  output: { imageUrl: "https://r2/a.png", listResults: ["https://r2/a.png", "", "https://r2/c.png"], listResultStamps: stamps },
})
const img = () => useWorkflowStore.getState().nodes.find((n) => n.id === "img")!.data as Record<string, unknown>

beforeEach(() => {
  toastError.mockClear()
  toastWarning.mockClear()
  useWorkflowStore.setState({ nodes: [node()] as never, edges: [], isReadOnly: false })
})
afterEach(() => {
  useWorkflowStore.setState({ nodes: [], edges: [] })
  vi.restoreAllMocks()
})

describe("a server-run list whose item the wallet declined", () => {
  it("keeps the wallet's words on the declined row and offers its step once for the run", () => {
    paintRunStates({ img: listRun([{}, { walletRefusal: OFFER }, {}]) } as never, { runId: "parts-1" })

    expect(img()).toMatchObject({ executionStatus: "completed", __listWalletRefusals: [null, OFFER, null] })
    expect(toastWarning).toHaveBeenCalledTimes(1)
    const [title, options] = toastWarning.mock.calls[0] as [string, { id: string; description: string; action: { label: string; onClick: () => void } }]
    expect(title).toBe("Some items of Generate Image did not run")
    expect(options).toMatchObject({ id: "wallet-offer-img", description: "You've reached today's limit. Try again tomorrow." })
    expect(options.action.label).toBe("Upgrade your plan")
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    options.action.onClick()
    expect(open).toHaveBeenCalledWith(LINK, "_blank", "noopener,noreferrer")

    // A repaint of the same run offers nothing again, and neither does a node it declined outright.
    useWorkflowStore.setState({ nodes: [node()] as never })
    paintRunStates({ img: listRun([{}, { walletRefusal: OFFER }, {}]) } as never, { runId: "parts-1" })
    offerWalletStepOnce(node(), { errorCode: "external_wallet_denied", walletRefusal: OFFER }, "parts-1")
    expect(toastWarning).toHaveBeenCalledTimes(1)
    expect(toastError).not.toHaveBeenCalled()
  })

  it("a reason alone is kept on its row and offers nothing", () => {
    paintRunStates({ img: listRun([{}, { walletRefusal: { reason: "payg_cap" } }, {}]) } as never, { runId: "parts-2" })
    expect(img().__listWalletRefusals).toEqual([null, { reason: "payg_cap" }, null])
    expect(toastWarning).not.toHaveBeenCalled()
  })

  it("a run with no declined row lands exactly as before, and empties an earlier run's", () => {
    paintRunStates({ img: listRun([{}, {}, {}]) } as never, { runId: "parts-3" })
    expect(img()).not.toHaveProperty("__listWalletRefusals")
    expect(toastWarning).not.toHaveBeenCalled()

    useWorkflowStore.setState({ nodes: [node({ __listWalletRefusals: [null, OFFER, null] })] as never })
    paintRunStates({ img: listRun([{}, {}, {}]) } as never, { runId: "parts-4" })
    expect(img().__listWalletRefusals).toBeUndefined()
  })

  it("a stamp the shared rules do not keep is no refusal: an unsafe link offers nothing", () => {
    paintRunStates({ img: listRun([{}, { walletRefusal: { reason: "daily_cap", offer: "upgrade", actionUrl: "javascript:alert(1)" } }, {}]) } as never, { runId: "parts-5" })
    expect(img().__listWalletRefusals).toEqual([null, { reason: "daily_cap" }, null])
    expect(toastWarning).not.toHaveBeenCalled()
  })

  it("a node another lane lands (a json producer's) offers the step its declined row carries, once", () => {
    const transcribe = { id: "tr", type: "transcribe", position: { x: 0, y: 0 }, data: { label: "Transcribe", executionStatus: "running" } }
    const run = {
      status: "completed",
      ...RAN,
      output: { text: "hello", json: { text: "hello" }, listResults: ["hello", "", "bye"], listResultStamps: [{}, { walletRefusal: OFFER }, {}] },
    }
    useWorkflowStore.setState({ nodes: [transcribe] as never })
    paintRunStates({ tr: run } as never, { runId: "parts-json" })
    paintRunStates({ tr: run } as never, { runId: "parts-json" })
    expect(toastWarning).toHaveBeenCalledTimes(1)
    expect((toastWarning.mock.calls[0] as [string])[0]).toBe("Some items of Transcribe did not run")
  })

  it("a reopen of that run keeps the words on the row, and offers nothing (the offer was the live run's)", () => {
    const [landed] = applyBackendExecutionState([node()] as never, { img: listRun([{}, { walletRefusal: OFFER }, {}]) } as never, { runId: "parts-6" })
    expect(landed!.data).toMatchObject({ __listWalletRefusals: [null, OFFER, null] })
    const [plain] = applyBackendExecutionState([node()] as never, { img: listRun([{}, {}, {}]) } as never, { runId: "parts-7" })
    expect(plain!.data).not.toHaveProperty("__listWalletRefusals")
    expect(toastWarning).not.toHaveBeenCalled()
  })
})

describe("a server-run Clip Pack that delivered without the clips the wallet declined", () => {
  const clipPack = () => ({ id: "pack", type: "clip-pack", position: { x: 0, y: 0 }, data: { label: "Clip Pack", executionStatus: "running" } })
  const packRun = (extra: Record<string, unknown>) => ({
    status: "completed",
    ...RAN,
    output: { videoUrl: "https://r2/c1.mp4", listResults: ["https://r2/c1.mp4"], listResultStamps: [{ clipKey: "k1", quality: "final" }], failedClips: 1, ...extra },
  })

  it("offers the wallet's step once for the run", () => {
    useWorkflowStore.setState({ nodes: [clipPack()] as never })
    paintRunStates({ pack: packRun({ failedClipsWalletRefusal: OFFER }) } as never, { runId: "pack-1" })
    expect(toastWarning).toHaveBeenCalledTimes(1)
    expect((toastWarning.mock.calls[0] as [string])[0]).toBe("Some items of Clip Pack did not run")
  })

  it("a pack the wallet did not decline offers nothing", () => {
    useWorkflowStore.setState({ nodes: [clipPack()] as never })
    paintRunStates({ pack: packRun({}) } as never, { runId: "pack-2" })
    expect(toastWarning).not.toHaveBeenCalled()
  })
})

describe("offerPartWalletStepOnce", () => {
  it("offers nothing without an offer, or for a paint that names no run", () => {
    offerPartWalletStepOnce(node(), { reason: "daily_cap" }, "solo-1")
    offerPartWalletStepOnce(node(), undefined, "solo-2")
    offerPartWalletStepOnce(node(), OFFER, undefined)
    expect(toastWarning).not.toHaveBeenCalled()
    offerPartWalletStepOnce(node(), OFFER, "solo-3")
    offerPartWalletStepOnce(node(), OFFER, "solo-3")
    expect(toastWarning).toHaveBeenCalledTimes(1)
  })

  it("offers nothing under the run's toast hold, and keeps the run's one offer for after it", () => {
    setSuppressToasts(true)
    try {
      offerPartWalletStepOnce(node(), OFFER, "held-1")
      offerWalletStepOnce(node(), { errorCode: "external_wallet_denied", walletRefusal: OFFER }, "held-1")
    } finally {
      setSuppressToasts(false)
    }
    expect(toastWarning).not.toHaveBeenCalled()
    expect(toastError).not.toHaveBeenCalled()
    // The hold spent nothing: the run's offer is made once it is released, and only once.
    offerPartWalletStepOnce(node(), OFFER, "held-1")
    offerWalletStepOnce(node(), { errorCode: "external_wallet_denied", walletRefusal: OFFER }, "held-1")
    expect(toastWarning).toHaveBeenCalledTimes(1)
    expect(toastError).not.toHaveBeenCalled()
  })
})
