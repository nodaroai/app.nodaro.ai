/**
 * What the Image Overlay preview reads from its wires: a wire set to "Item"
 * picks that item of a list output, exactly as the run does. Before, every
 * wire from one list read the list's first item, so three layers from Split
 * into Layers previewed as the same layer three times.
 */
import { describe, it, expect, beforeEach } from "vitest"
import { renderHook } from "@testing-library/react"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { useImageOverlayUpstream } from "../use-image-overlay-upstream"

const node = (id: string, type: string, data: Record<string, unknown> = {}) =>
  ({ id, type, position: { x: 0, y: 0 }, data: { label: type, ...data } }) as unknown as WorkflowNode
const wire = (source: string, sourceHandle: string | null, target: string, targetHandle: string, data?: Record<string, unknown>) =>
  ({ id: `${source}:${sourceHandle}->${target}:${targetHandle}`, source, target, sourceHandle, targetHandle, ...(data ? { data } : {}) }) as WorkflowEdge

const LAYERS = ["https://x/layer-1.png", "https://x/layer-2.png", "https://x/layer-3.png"]

function graph(withItems: boolean) {
  const nodes = [
    node("base", "upload-image", { url: "https://x/base.jpg" }),
    node("list", "list", { columns: [{ id: "c", handleId: "c", name: "Layers", type: "image-url" }], rows: LAYERS.map((u) => [u]) }),
    node("io", "image-overlay", { layers: [] }),
  ]
  const item = (n: number) => (withItems ? { outputMode: "item", itemIndex: String(n) } : undefined)
  const edges = [
    wire("base", "image", "io", "image"),
    wire("list", "c", "io", "overlay", item(1)),
    wire("list", "c", "io", "overlay2", item(2)),
    wire("list", "c", "io", "overlay3", item(3)),
  ]
  return { nodes, edges }
}

describe("useImageOverlayUpstream — a list wire set to Item", () => {
  beforeEach(() => {
    useWorkflowStore.setState({ isReadOnly: false, ...graph(true) } as never)
  })

  it("gives each layer handle the item its wire picks", () => {
    const { result } = renderHook(() => useImageOverlayUpstream("io"))
    expect(result.current.base).toBe("https://x/base.jpg")
    expect(result.current.layers).toEqual(LAYERS)
  })

  it("a wire with no Item pick still reads the output itself", () => {
    useWorkflowStore.setState({ isReadOnly: false, ...graph(false) } as never)
    const { result } = renderHook(() => useImageOverlayUpstream("io"))
    expect(new Set(result.current.layers).size).toBe(1)
  })
})
