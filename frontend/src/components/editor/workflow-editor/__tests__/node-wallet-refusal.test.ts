/**
 * What a deployment's external wallet said when it declined a node's run is
 * told on the node in one place: where a single run of the node rejects
 * (`executeNode`), whoever called it — a Run click, auto-execute, the AI
 * writer, a Sub-Workflow's child. It is forgotten as a run starts, so an
 * earlier run's refusal never stands over a later, unrelated failure; a list
 * batch's iterations leave it to the batch.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act } from "@testing-library/react"

const m = vi.hoisted(() => ({
  splitMediaApi: vi.fn(() => Promise.resolve({ jobId: "c0ffee00-0000-4000-8000-0000000000aa" })),
  toastError: vi.fn(),
}))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: m.toastError, info: vi.fn(), warning: vi.fn() }) }))
vi.mock("@/lib/supabase", () => ({ createClient: () => ({}) }))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  splitMediaApi: m.splitMediaApi,
}))
const wired = vi.hoisted(() => ({ inputs: {} as Record<string, unknown> }))
vi.mock("../node-input-resolver", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../node-input-resolver")>()),
  resolveNodeInputs: vi.fn(() => ({ ...wired.inputs })),
}))

import type { WorkflowNode } from "@/types/nodes"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { executeNode } from "../execute-node"
import { forgetNodeWalletRefusal, tellNodeWalletRefusal, type NodeRunStore } from "../node-wallet-refusal"

const VIDEO = "https://media.example.test/ad.mp4"
const REFUSAL = { reason: "daily_cap" }
const DENIED = "The shared wallet could not authorize this generation."
const declined = (walletRefusal: Record<string, string>) => Object.assign(new Error(DENIED), { code: "external_wallet_denied", walletRefusal })

const ctx = () => ({
  userId: "u1", projectId: "p1",
  trackInterval: (i: unknown) => i,
  untrackInterval: (i: unknown) => clearInterval(i as ReturnType<typeof setInterval>),
  save: vi.fn(), setIsRunning: vi.fn(), isWorkflowStale: () => false, isStorageError: () => false,
  setShowStorageExceeded: vi.fn(), setStorageExceededData: vi.fn(), setShowInsufficientCredits: vi.fn(),
}) as never

function place(data: Record<string, unknown> = {}): WorkflowNode {
  const node = { id: "split", type: "split-media", position: { x: 0, y: 0 }, data: { label: "Split", fieldMappings: {}, chunkDuration: 10, ...data } } as unknown as WorkflowNode
  act(() => useWorkflowStore.setState({ nodes: [node], edges: [], isReadOnly: false } as never))
  return node
}

const dataOf = () => useWorkflowStore.getState().nodes.find((n) => n.id === "split")!.data as Record<string, unknown>

/** The workflow store as executeNode hands it in. */
const store: NodeRunStore = {
  dataOf: (id) => useWorkflowStore.getState().nodes.find((n) => n.id === id)?.data as Record<string, unknown> | undefined,
  updateNodeData: (id, patch) => useWorkflowStore.getState().updateNodeData(id, patch),
}

/** One run of the node, as auto-execute and the AI writer call it: straight into executeNode, no optimistic flip. */
async function directRun(node: WorkflowNode, ...rest: unknown[]) {
  const p = (executeNode as (...args: unknown[]) => Promise<string>)(node, ctx(), ...rest).catch(() => undefined)
  await vi.advanceTimersByTimeAsync(2_100)
  await p
  return dataOf()
}

beforeEach(() => {
  vi.useFakeTimers()
  m.splitMediaApi.mockClear()
  m.toastError.mockClear()
  wired.inputs = { videoUrl: VIDEO }
})
afterEach(() => vi.useRealTimers())

describe("a single run's failure, whoever called it", () => {
  it("a decline that says why and offers no step: the failed node holds what the wallet said, with no toast", async () => {
    m.splitMediaApi.mockImplementationOnce(() => Promise.reject(declined(REFUSAL)))
    const data = await directRun(place())
    expect(data.executionStatus).toBe("failed")
    expect(data.walletRefusal).toEqual(REFUSAL)
    expect(m.toastError).not.toHaveBeenCalled()
  })

  it("an earlier run's refusal is forgotten as the next run starts, so another failure stands alone", async () => {
    m.splitMediaApi.mockImplementationOnce(() => Promise.reject(new Error("Provider timed out")))
    const data = await directRun(place({ executionStatus: "failed", walletRefusal: REFUSAL }))
    expect(data.executionStatus).toBe("failed")
    expect(data.walletRefusal).toBeUndefined()
  })

  it("forgotten even when the run is refused before it writes a status of its own", async () => {
    wired.inputs = {}
    const data = await directRun(place({ executionStatus: "failed", walletRefusal: REFUSAL }))
    expect(m.splitMediaApi).not.toHaveBeenCalled()
    expect(data.walletRefusal).toBeUndefined()
  })

  it("a list batch's iteration leaves the node's refusal to its batch", async () => {
    m.splitMediaApi.mockImplementationOnce(() => Promise.reject(declined(REFUSAL)))
    const data = await directRun(place(), undefined, VIDEO, 0, "list-run")
    expect(data.walletRefusal).toBeUndefined()
  })
})

describe("tellNodeWalletRefusal / forgetNodeWalletRefusal", () => {
  it("tells it on a node its run left failed, or in its run's own pending flip", () => {
    for (const status of ["failed", "pending"]) {
      place({ executionStatus: status })
      tellNodeWalletRefusal(store, "split", declined(REFUSAL))
      expect(dataOf().walletRefusal).toEqual(REFUSAL)
    }
  })

  it("not on a node the run no longer owns, for any other failure, or when the node holds it already", () => {
    for (const status of ["idle", "completed", "running", undefined]) {
      place({ executionStatus: status })
      tellNodeWalletRefusal(store, "split", declined(REFUSAL))
      expect(dataOf().walletRefusal).toBeUndefined()
    }
    place({ executionStatus: "failed" })
    tellNodeWalletRefusal(store, "split", new Error("Provider timed out"))
    tellNodeWalletRefusal(store, "split", Object.assign(new Error(DENIED), { code: "external_wallet_denied" }))
    expect(dataOf().walletRefusal).toBeUndefined()
    const held = { reason: "payg_cap" }
    place({ executionStatus: "failed", walletRefusal: held })
    tellNodeWalletRefusal(store, "split", declined(REFUSAL))
    expect(dataOf().walletRefusal).toBe(held)
  })

  it("forgetting writes nothing on a node that holds none", () => {
    place({ executionStatus: "failed" })
    const before = useWorkflowStore.getState().nodes
    forgetNodeWalletRefusal(store, "split")
    expect(useWorkflowStore.getState().nodes).toBe(before)
  })
})
