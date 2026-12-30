// @test-units-by-name it runs one Component node, which is no unit
/**
 * A component left without a picture can cost more than the price its node stores
 * (its video is then made from text), and one given a text costs what its words
 * make of it. Only the server knows how much that is, so the two moments a run can
 * still stop at its price wait for the answer: the confirmation, which quotes it,
 * and the balance check, which compares it. A price that cannot be had never blocks
 * the run.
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
import { tx } from "@/lib/i18n"
import { componentEstimateQuery } from "@/lib/component-credits"
import { confirmRunOrAbort, detachActiveWorkflowStream, handleRun } from "../run-handlers"

const component = (appSlug: string): ComponentNodeData => ({
  label: "Animate", appSlug, appVersionId: "v1", pinnedVersion: 1, creatorName: "Maya", creatorId: "u", executionStatus: "idle",
  estimatedCredits: 66, exposedSettings: {},
  componentMetadata: { inputs: [{ id: "in::a", name: "Picture", type: "image", required: true, fieldKey: "url" }], outputs: [], exposedSettings: [] },
})
/** One that takes words. */
const speaking = (): ComponentNodeData => {
  const data = component(`speaking-${++slug}`)
  return { ...data, estimatedCredits: 429, componentMetadata: { ...data.componentMetadata, inputs: [{ id: "in::b", name: "Words", type: "text", required: true, fieldKey: "b" }] } }
}
const TOLD = [workflowEdge("text", "c", { targetHandle: "in_in::b" })]
const photo = nodeOf("photo", "upload-image", { label: "Photo", url: "https://cdn.example/p.png" })
const WIRED = [workflowEdge("photo", "c", { targetHandle: "in_in::a" })]

/** One component per test: a price that could not be had is not asked for again for a minute. */
let slug = 0
const canvas = (edges: WorkflowEdge[] = [], data = component(`animate-${++slug}`)) => {
  const node = nodeOf("c", "component", data)
  const nodes = [photo, nodeOf("text", "text-prompt", { label: "Text", text: "a fox" }), node]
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
  const press = async (edges?: WorkflowEdge[], ms = 1_000, data?: ComponentNodeData) => {
    canvas(edges, data)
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

  it("words wired in: the price of a run with those words, which the balance covers where the stored one is above it", async () => {
    api.estimate.mockResolvedValue({ estimatedCredits: 77 })
    const ctx = await press(TOLD, 1_000, speaking())
    expect(api.estimate.mock.calls.map(([request]) => [request.exposedSettings, request.emptyInputs])).toEqual([[{ "in::b:b": "a fox" }, []]])
    expect(ctx.setInsufficientCreditsData).not.toHaveBeenCalled()
    expect(api.run).toHaveBeenCalledTimes(1)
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

  it("words wired in: quotes the run with those words", async () => {
    api.estimate.mockResolvedValue({ estimatedCredits: 286 })
    const { node, nodes, edges } = canvas(TOLD, speaking())
    const confirmRun = vi.fn(async (_info: { estimatedCredits: number | null }) => true)
    const asked = confirmRunOrAbort(executionContext({ confirmRun }), [node], nodes, edges, "all", true)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await asked).toBe(true)
    expect(confirmRun.mock.calls[0]![0].estimatedCredits).toBe(286)
    expect(confirmRun.mock.calls[0]![0]).not.toHaveProperty("priceUnchecked")
  })

  describe.each([
    ["refused", () => Promise.reject(new Error("503")), 1_000],
    ["still on its way after five seconds", () => new Promise<never>(() => {}), 6_000],
  ])("the price of the words it is given now is %s", (_why, answer, ms) => {
    it.each(["all", "continue-failed", "render-final"] as const)("%s: asks first, at the most of what is known, and says that it is not checked", async (trigger) => {
      const data = speaking()
      // The last answer was for one line; the text has more by now.
      queryClient.setQueryData(componentEstimateQuery({ ...data, exposedSettings: { "in::b:b": "one line" } }, []).queryKey, { estimatedCredits: 77 })
      api.estimate.mockImplementation(answer)
      const { node, nodes, edges } = canvas(TOLD, data)
      const confirmRun = vi.fn(async (_info: object) => true)
      const asked = confirmRunOrAbort(executionContext({ confirmRun }), [node], nodes, edges, trigger, true, undefined, trigger === "render-final" ? "c" : undefined)
      await vi.advanceTimersByTimeAsync(ms)
      expect(await asked).toBe(true)
      expect(confirmRun).toHaveBeenCalledWith(expect.objectContaining({ estimatedCredits: 429, priceUnchecked: true, priceNotes: [tx("component.price.unchecked")] }))
    })
  })
})
