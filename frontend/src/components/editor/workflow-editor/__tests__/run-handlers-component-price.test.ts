// @test-units-by-name it runs one Component node, which is no unit
/**
 * A component left without a picture can cost more than the price its node stores
 * (its video is then made from text). Only the server knows by how much, so the
 * two moments a run can still stop at its price wait for the answer: the
 * confirmation, which quotes it, and the balance check, which compares it. A price
 * that cannot be had never blocks the run.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const api = vi.hoisted(() => ({ estimate: vi.fn(), balance: vi.fn(), run: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() } }))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  estimateComponentCredits: api.estimate,
  getUserCredits: api.balance,
  runWorkflow: api.run,
  streamWorkflowExecution: () => () => {},
}))
vi.mock("@/lib/edition", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/edition")>()), hasCredits: () => true }))
vi.mock("@/hooks/use-auth", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/hooks/use-auth")>()), getCachedUserId: () => "u1" }))
vi.mock("@/ee/hooks/use-model-credits", () => ({ getCachedCredits: () => undefined }))
vi.mock("../execute-node", () => ({ executeNode: vi.fn(), rejectAllManualEdits: vi.fn() }))

import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { queryClient } from "@/lib/query-client"
import { nodeOf, workflowEdge } from "@/test-utils/typed-mocks"
import { executionContext } from "@/test-utils/typed-mocks-workflow-editor"
import type { ComponentNodeData, WorkflowEdge } from "@/types/nodes"
import { confirmRunOrAbort, detachActiveWorkflowStream, handleRun } from "../run-handlers"

const component = (appSlug: string): ComponentNodeData => ({
  label: "Animate", appSlug, appVersionId: "v1", pinnedVersion: 1, creatorName: "Maya", creatorId: "u", executionStatus: "idle",
  estimatedCredits: 66, exposedSettings: {},
  componentMetadata: { inputs: [{ id: "in::a", name: "Picture", type: "image", required: true, fieldKey: "url" }], outputs: [], exposedSettings: [] },
})
const photo = nodeOf("photo", "upload-image", { label: "Photo", url: "https://cdn.example/p.png" })
const WIRED = [workflowEdge("photo", "c", { targetHandle: "in_in::a" })]

/** One component per test: a price that could not be had is not asked for again for a minute. */
let slug = 0
const canvas = (edges: WorkflowEdge[] = []) => {
  const node = nodeOf("c", "component", component(`animate-${++slug}`))
  const nodes = [photo, node]
  useWorkflowStore.setState({ nodes, edges, workflowId: "wf-1", isDirty: false, isReadOnly: false })
  return { node, nodes, edges }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  api.estimate.mockResolvedValue({ estimatedCredits: 66, estimatedCreditsWithoutPictures: 143 })
  api.balance.mockResolvedValue({ total: 100, tier: "free" })
  api.run.mockResolvedValue({ executionId: "exec-1" })
})
afterEach(() => {
  detachActiveWorkflowStream()
  queryClient.clear()
  vi.useRealTimers()
})

describe("the balance check before a Run", () => {
  /** The toolbar Run on this canvas, `ms` after the click. */
  const press = async (edges?: WorkflowEdge[], ms = 1_000) => {
    canvas(edges)
    const ctx = executionContext()
    const run = handleRun(ctx, "p1", "wf-1", vi.fn(async () => undefined), vi.fn())
    await vi.advanceTimersByTimeAsync(ms)
    await run
    expect(api.balance).toHaveBeenCalledTimes(1)
    return ctx
  }

  it("the picture left out: waits for that run's price, and stops a run the balance does not cover", async () => {
    const ctx = await press()
    expect(ctx.setInsufficientCreditsData).toHaveBeenCalledWith(expect.objectContaining({ required: 143, available: 100 }))
    expect(api.run).not.toHaveBeenCalled()
  })

  it("the picture wired in: the price the node stores, and nothing to wait for", async () => {
    const ctx = await press(WIRED)
    expect(ctx.setInsufficientCreditsData).not.toHaveBeenCalled()
    expect(api.run).toHaveBeenCalledTimes(1)
    expect(api.estimate).not.toHaveBeenCalled()
  })

  it.each([
    ["refused", () => Promise.reject(new Error("503")), 1_000],
    ["still on its way after five seconds", () => new Promise<never>(() => {}), 6_000],
  ])("a price %s: the run goes on, checked at the stored one", async (_why, answer, ms) => {
    api.estimate.mockImplementation(answer)
    const ctx = await press(undefined, ms)
    expect(ctx.setInsufficientCreditsData).not.toHaveBeenCalled()
    expect(api.run).toHaveBeenCalledTimes(1)
  })
})

describe("the confirmation before a run", () => {
  it.each(["all", "continue-failed", "render-final"] as const)("%s: quotes the run without its picture", async (trigger) => {
    const { node, nodes, edges } = canvas()
    const confirmRun = vi.fn(async (_info: { estimatedCredits: number | null; lines?: readonly { nodeId: string; credits: number }[] }) => true)
    const asked = confirmRunOrAbort(executionContext({ confirmRun }), [node], nodes, edges, trigger, true, undefined, trigger === "render-final" ? "c" : undefined)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await asked).toBe(true)
    const info = confirmRun.mock.calls[0]![0]
    expect(info.estimatedCredits).toBe(143)
    // The two that itemise the run: its line is the same figure.
    if (trigger !== "all") expect(info.lines?.map((l) => [l.nodeId, l.credits])).toEqual([["c", 143]])
  })
})
