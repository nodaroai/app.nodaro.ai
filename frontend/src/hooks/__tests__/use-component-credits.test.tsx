import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"
import type { ReactNode } from "react"
import type { ComponentHandle } from "@nodaro/shared/apps"
import type { ComponentNodeData } from "@/types/nodes"

const { estimate, store, edition } = vi.hoisted(() => ({
  estimate: vi.fn(),
  store: { edges: [] as Array<{ target: string; targetHandle: string }> },
  edition: { credits: true },
}))
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), estimateComponentCredits: estimate }))
vi.mock("@/lib/edition", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/edition")>()), hasCredits: () => edition.credits }))
vi.mock("@/hooks/use-workflow-store", () => ({ useWorkflowStore: (read: (s: typeof store) => unknown) => read(store) }))

import { CanvasModeContext } from "@/components/nodes/read-only-canvas-context"
import { useComponentCredits, useComponentPrices } from "@/hooks/use-component-credits"
import { queryClient } from "@/lib/query-client"
import { nodeOf } from "@/test-utils/typed-mocks"

const picture: ComponentHandle = { id: "in::a", name: "Picture", type: "image", required: true, fieldKey: "url" }
const component = (more: Partial<ComponentNodeData> = {}): ComponentNodeData => ({
  label: "Animate", appSlug: "animate", appVersionId: "v1", pinnedVersion: 1, creatorName: "Maya", creatorId: "u", executionStatus: "idle",
  estimatedCredits: 66, exposedSettings: {}, componentMetadata: { inputs: [picture], outputs: [], exposedSettings: [] }, ...more,
})
const given = [{ target: "c", targetHandle: "in_in::a" }]
const viewing = ({ children }: { children: ReactNode }) => <CanvasModeContext.Provider value="view">{children}</CanvasModeContext.Provider>
/** Long enough for a question to stand, be sent and be answered. */
const answered = (ms = 500) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

beforeEach(() => {
  vi.useFakeTimers()
  estimate.mockReset().mockResolvedValue({ estimatedCredits: 66, estimatedCreditsWithoutPictures: 143 })
  store.edges = []
  edition.credits = true
})
afterEach(() => {
  queryClient.clear()
  vi.useRealTimers()
})

describe("useComponentCredits: the credits a Component node shows", () => {
  it("its picture input empty: the stored price, then the price of a run without it", async () => {
    const { result } = renderHook(() => useComponentCredits("c", component()))
    expect(result.current).toBe(66)
    await answered()
    expect(result.current).toBe(143)
    expect(estimate.mock.calls.map(([request]) => request)).toEqual([expect.objectContaining({ appSlug: "animate", emptyInputs: ["in::a"] })])
  })

  it("a text typed into it: one question, once the typing rests, and the last price until its answer lands", async () => {
    const { result, rerender } = renderHook(({ text }) => useComponentCredits("c", component({ exposedSettings: { "tts:directText": text } })), { initialProps: { text: "" } })
    await answered()
    expect(result.current).toBe(143)
    estimate.mockClear().mockResolvedValue({ estimatedCredits: 198, estimatedCreditsWithoutPictures: 275 })
    for (const text of ["a", "a l", "a long", "a long speech"]) {
      rerender({ text })
      await answered(100)
      expect(result.current).toBe(143)
    }
    expect(estimate).not.toHaveBeenCalled()
    await answered()
    expect(estimate.mock.calls.map(([request]) => request.exposedSettings)).toEqual([{ "tts:directText": "a long speech" }])
    expect(result.current).toBe(275)
  })

  it("its picture wired in: the stored price, and the server is not asked", async () => {
    store.edges = given
    const { result } = renderHook(() => useComponentCredits("c", component()))
    await answered()
    expect(result.current).toBe(66)
    expect(estimate).not.toHaveBeenCalled()
  })

  it("a component that asks for no picture, or a node that is no component, asks nothing", async () => {
    const none = component({ componentMetadata: { inputs: [{ ...picture, type: "text", fieldKey: "text" }], outputs: [], exposedSettings: [] } })
    expect(renderHook(() => useComponentCredits("c", none)).result.current).toBe(66)
    expect(renderHook(() => useComponentCredits("c", undefined)).result.current).toBeUndefined()
    await answered()
    expect(estimate).not.toHaveBeenCalled()
  })

  it("asks no price on a view-only canvas, nor on an install without credits", async () => {
    expect(renderHook(() => useComponentCredits("c", component()), { wrapper: viewing }).result.current).toBe(66)
    edition.credits = false
    expect(renderHook(() => useComponentCredits("c", component())).result.current).toBe(66)
    await answered()
    expect(estimate).not.toHaveBeenCalled()
  })

  it("a refused price leaves the stored one", async () => {
    estimate.mockRejectedValue(new Error("no price"))
    const { result } = renderHook(() => useComponentCredits("c", component()))
    await answered()
    expect(estimate).toHaveBeenCalled()
    expect(result.current).toBe(66)
  })
})

describe("useComponentPrices: the prices a run's total counts", () => {
  const NODES = [nodeOf("c", "component", component()), nodeOf("img", "generate-image", { label: "img" })]

  it("asks for them with no node on screen, and changes when one lands", async () => {
    const { result } = renderHook(() => useComponentPrices(NODES, []))
    const before = result.current
    await answered()
    expect(estimate).toHaveBeenCalledTimes(1)
    expect(result.current).not.toBe(before)
  })

  it("asks nothing when told not to, on a view-only canvas, or on an install without credits", async () => {
    renderHook(() => useComponentPrices(NODES, [], false))
    renderHook(() => useComponentPrices(NODES, []), { wrapper: viewing })
    edition.credits = false
    renderHook(() => useComponentPrices(NODES, []))
    await answered()
    expect(estimate).not.toHaveBeenCalled()
  })
})
