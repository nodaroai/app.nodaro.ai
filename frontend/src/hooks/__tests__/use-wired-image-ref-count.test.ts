import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

// use-workflow-store imports @xyflow/react; mock the change-appliers it uses.
vi.mock("@xyflow/react", () => ({
  applyNodeChanges: (_c: unknown, n: unknown) => n,
  applyEdgeChanges: (_c: unknown, e: unknown) => e,
  addEdge: (c: Record<string, unknown>, e: unknown[]) => [...e, { ...c, id: "e1" }],
}))

import { buildCreditModelIdentifier } from "@/components/editor/config-panels/helpers"
import { useImageInputGraph, useWiredImageRefCount } from "@/hooks/use-wired-image-ref-count"
import { useWorkflowStore } from "@/hooks/use-workflow-store"

const PANELS = Array.from({ length: 8 }, (_, i) => `https://cdn.example.com/panel-${i}.png`)
const node = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, position: { x: 0, y: 0 }, data })
const edge = (source: string, sourceHandle: string, target: string, targetHandle: string) => ({ id: `${source}-${target}`, source, sourceHandle, target, targetHandle })

/**
 * The figure on an image node's Run button counts the pictures its wires bring.
 * A wire that jumps through a Teleport pair is the wire behind it, for the run
 * and so for the count: a Reference Sheet hands on every panel either way.
 */
const { counted } = vi.hoisted(() => ({ counted: vi.fn() }))
vi.mock("@nodaro/render-rules", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@nodaro/render-rules")>()
  return { ...actual, wiredImageCount: (...args: Parameters<typeof actual.wiredImageCount>) => { counted(); return actual.wiredImageCount(...args) } }
})

describe("the pictures wired into an image node", () => {
  const nodes = [node("sheet", "reference-sheet", { panelUrls: PANELS }), node("send", "teleport-send", { channel: "a" }), node("receive", "teleport-receive", { channel: "a" }), node("image", "generate-image")]
  const wiredTo = (...edges: ReturnType<typeof edge>[]) => act(() => useWorkflowStore.setState({ nodes, edges } as never))
  const direct = () => wiredTo(edge("sheet", "panels", "image", "references"))
  const teleported = () => wiredTo(edge("sheet", "panels", "send", "in"), edge("send", "out", "receive", "in"), edge("receive", "out", "image", "references"))

  beforeEach(direct)

  it("counts a sheet's panels, wired straight and through a Teleport pair", () => {
    expect(renderHook(() => useWiredImageRefCount("image")).result.current).toBe(PANELS.length)
    teleported()
    expect(renderHook(() => useWiredImageRefCount("image")).result.current).toBe(PANELS.length)
  })

  it("is not counted again while nodes are dragged or selected, and is when what they hold changes", () => {
    const { result } = renderHook(() => useWiredImageRefCount("image"))
    const graph = renderHook(() => useImageInputGraph("image", "kling-image-4"))
    const before = graph.result.current
    const change = (of: (node: WorkflowNode) => WorkflowNode) => act(() => useWorkflowStore.setState((s) => ({ nodes: s.nodes.map(of) })))
    counted.mockClear()
    change((n) => ({ ...n, position: { x: 40, y: 80 }, selected: true, dragging: true }))
    expect(counted).not.toHaveBeenCalled()
    expect(graph.result.current).toBe(before)

    change((n) => (n.id === "sheet" ? { ...n, data: { ...n.data, panelUrls: PANELS.slice(0, 3) } } as WorkflowNode : n))
    expect(result.current).toBe(3)
    act(() => useWorkflowStore.setState({ edges: [] as WorkflowEdge[] }))
    expect(result.current).toBe(0)
  })

  it("prices Kling Image 4.0 by the same pictures", () => {
    const priced = () => renderHook(() => buildCreditModelIdentifier("kling-image-4", {}, useWiredImageRefCount("image"), undefined, useImageInputGraph("image", "kling-image-4"))).result.current
    const straight = priced()
    expect(straight).toContain(`:${PANELS.length}ref`)
    teleported()
    expect(priced()).toBe(straight)
  })
})
