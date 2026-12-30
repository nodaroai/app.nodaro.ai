// @test-units-by-name it prices one Component node, which is no unit
/**
 * A run's total counts a Component node at the figure the node itself shows. While
 * the node leaves a picture out, or its component takes a text, that figure is the
 * server's answer, so a total asks for it too and is read again when it lands,
 * whether or not the node is on screen: Run from here, Run up to here and the
 * Execute badge on the canvas, and the Run price of an app's page.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"

const { estimate } = vi.hoisted(() => ({ estimate: vi.fn() }))
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), estimateComponentCredits: estimate }))
vi.mock("@/lib/edition", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/edition")>()), hasCredits: () => true }))
vi.mock("@/hooks/use-model-credit-cost", () => ({
  isModelRefused: () => false,
  getCachedModelCredits: () => undefined,
  prefetchModelCreditCosts: async () => undefined,
  isQuoteKey: () => false,
}))

import { estimateRunCredits } from "@/components/editor/workflow-editor/estimate-run-credits"
import { useComponentCredits } from "@/hooks/use-component-credits"
import { useLiveRunFigure } from "@/hooks/use-live-run-estimate"
import { useRunSetPrice } from "@/hooks/use-run-from-here-credits"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { queryClient } from "@/lib/query-client"
import { nodeOf, workflowEdge } from "@/test-utils/typed-mocks"
import type { ComponentNodeData, WorkflowEdge } from "@/types/nodes"

const data: ComponentNodeData = {
  label: "Animate", appSlug: "animate", appVersionId: "v1", pinnedVersion: 1, creatorName: "Maya", creatorId: "u", executionStatus: "idle",
  estimatedCredits: 66, exposedSettings: {},
  componentMetadata: { inputs: [{ id: "in::a", name: "Picture", type: "image", required: true, fieldKey: "url" }], outputs: [], exposedSettings: [] },
}
const NODES = [nodeOf("photo", "upload-image", { label: "Photo", url: "https://cdn.example/p.png" }), nodeOf("c", "component", data)]
const RUN = [NODES[1]!]
const UNWIRED: WorkflowEdge[] = []
const WIRED = [workflowEdge("photo", "c", { targetHandle: "in_in::a" })]
/** One that takes words, wired from a Text node. */
const speaking: ComponentNodeData = { ...data, estimatedCredits: 429, componentMetadata: { ...data.componentMetadata, inputs: [{ id: "in::b", name: "Words", type: "text", required: true, fieldKey: "b" }] } }
const SPOKEN = [nodeOf("text", "text-prompt", { label: "Text", text: "a fox\na hen" }), nodeOf("c", "component", speaking)]
const TOLD = [workflowEdge("text", "c", { targetHandle: "in_in::b" })]
/** What the server is asked for, of each question: the words given, and the inputs left empty. */
const asked = () => estimate.mock.calls.map(([request]) => [request.exposedSettings, request.emptyInputs])
const figures = (credits: number) => expect.objectContaining({ credits, hold: credits })
const cost = () => undefined
const deps = { getCachedCredits: cost, prefetchModelCredits: async () => {} }
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

beforeEach(() => {
  vi.useFakeTimers()
  estimate.mockReset().mockResolvedValue({ estimatedCredits: 66, estimatedCreditsWithoutPictures: 143 })
  useWorkflowStore.setState({ nodes: NODES, edges: UNWIRED })
})
afterEach(() => {
  queryClient.clear()
  useWorkflowStore.setState({ nodes: [], edges: [] })
  vi.useRealTimers()
})

describe("a run's total on the canvas", () => {
  it("the picture left out: the node and the total show the same, before the answer and after it", async () => {
    const { result } = renderHook(() => ({ node: useComponentCredits("c", data), total: useRunSetPrice(RUN, NODES, UNWIRED) }))
    expect(result.current).toEqual({ node: 66, total: figures(66) })
    await pass(1_000)
    expect(result.current).toEqual({ node: 143, total: figures(143) })
    expect(estimate).toHaveBeenCalledTimes(1)
  })

  it("with the node off screen: the total asks by itself, and its answer stays for as long as it shows", async () => {
    const { result, unmount } = renderHook(() => useRunSetPrice(RUN, NODES, UNWIRED))
    await pass(1_000)
    expect(result.current).toEqual(figures(143))
    await pass(6 * 60_000)
    expect(estimateRunCredits(RUN, NODES, UNWIRED, cost)).toBe(143)
    // Nothing shows the price any more: the answer goes, as every unused one does.
    unmount()
    await pass(6 * 60_000)
    expect(estimateRunCredits(RUN, NODES, UNWIRED, cost)).toBe(66)
  })

  it("words wired in: the node and the total show the price of a run with those words, asked for once", async () => {
    estimate.mockResolvedValue({ estimatedCredits: 286 })
    useWorkflowStore.setState({ nodes: SPOKEN, edges: TOLD })
    const { result } = renderHook(() => ({ node: useComponentCredits("c", speaking), total: useRunSetPrice([SPOKEN[1]!], SPOKEN, TOLD) }))
    expect(result.current).toEqual({ node: 429, total: figures(429) })
    await pass(1_000)
    expect(result.current).toEqual({ node: 286, total: figures(286) })
    expect(asked()).toEqual([[{ "in::b:b": "a fox\na hen" }, []]])
  })

  it("the picture unwired: the total follows, and back once it is wired again", async () => {
    const { result, rerender } = renderHook(({ edges }) => useRunSetPrice(RUN, NODES, edges), { initialProps: { edges: WIRED } })
    await pass(1_000)
    expect(result.current).toEqual(figures(66))
    expect(estimate).not.toHaveBeenCalled()
    rerender({ edges: UNWIRED })
    await pass(1_000)
    expect(result.current).toEqual(figures(143))
    rerender({ edges: WIRED })
    expect(result.current).toEqual(figures(66))
  })
})

describe("the Run price of an app's page", () => {
  const page = (signedIn: boolean | undefined, edges = UNWIRED) =>
    renderHook(() => useLiveRunFigure({ nodes: NODES, edges, enabled: true, signedIn }, deps)).result

  it("the app holds a component without its picture: the price of that run, once the server says it", async () => {
    const result = page(true)
    expect(result.current.total).toBe(66)
    await pass(2_000)
    expect(result.current.total).toBe(143)
  })

  it("a component given a text of the app: asked for with the words its user types, not with those the app was saved with", async () => {
    estimate.mockImplementation(async ({ exposedSettings, emptyInputs }) => ({ estimatedCredits: emptyInputs.length > 0 ? 143 : 143 * String(exposedSettings["in::b:b"]).split("\n").length }))
    const { result, rerender } = renderHook(
      ({ text }) => useLiveRunFigure({ nodes: SPOKEN, edges: TOLD, inputValues: { text: { text } }, enabled: true, signedIn: true }, deps),
      { initialProps: { text: "a cat" } },
    )
    await pass(2_000)
    expect(result.current.total).toBe(143)
    rerender({ text: "a cat\na dog\na cow" })
    await pass(2_000)
    expect(result.current.total).toBe(429)
    expect(asked()).toEqual([[{ "in::b:b": "a cat" }, []], [{ "in::b:b": "a cat\na dog\na cow" }, []]])
  })

  it("with its picture wired, and for a visitor who is not signed in, the server is not asked", async () => {
    const [wired, visitor] = [page(true, WIRED), page(false)]
    await pass(2_000)
    expect([wired.current.total, visitor.current.total]).toEqual([66, 66])
    expect(estimate).not.toHaveBeenCalled()
  })
})
