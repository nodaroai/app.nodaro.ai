/**
 * The image input of a masked Modify Image counts the images its run sends by
 * assembling the run's whole request (`modifyImageSentImages`). The popover
 * does that only when the graph changes, never on a plain re-render while it
 * is open, and shows the count of rows that fit.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { act, render } from "@testing-library/react"
import type { WorkflowNode, WorkflowEdge } from "@/types/nodes"
import { useWorkflowStore } from "@/hooks/use-workflow-store"

const sent = vi.hoisted(() => vi.fn((..._args: unknown[]) => 14))
vi.mock("@/components/editor/workflow-editor/modify-image-sent-images", () => ({ modifyImageSentImages: sent }))
// No React Flow instance is mounted: `getNode` reads the store's node, the
// same object React Flow hands back for it.
vi.mock("@xyflow/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@xyflow/react")>()),
  useReactFlow: () => ({ setCenter: () => {}, getNode: (id: string) => useWorkflowStore.getState().nodes.find((n) => n.id === id) }),
}))

import { HandlePopover } from "../handle-popover"

const modify = {
  id: "mi",
  type: "modify-image",
  position: { x: 0, y: 0 },
  data: { label: "Modify Image", prompt: "make the sky pink", provider: "nano-banana-3", maskUrl: "https://cdn.example/mask.png" },
} as unknown as WorkflowNode
const upload = (i: number) =>
  ({ id: `up${i}`, type: "upload-image", position: { x: 0, y: 0 }, data: { label: `Photo ${i}`, url: `https://cdn.example/${i}.png` } }) as unknown as WorkflowNode
const wire = (i: number) => ({ id: `e${i}`, source: `up${i}`, target: "mi", sourceHandle: "image", targetHandle: "image" }) as WorkflowEdge

const popover = <HandlePopover nodeId="mi" handleId="image" direction="target" label="Image" />

describe("the masked Modify Image count in the image input's popover", () => {
  beforeEach(() => {
    sent.mockClear()
    useWorkflowStore.setState({ nodes: [upload(1), upload(2), modify], edges: [wire(1), wire(2)] })
  })

  it("assembles the request once across re-renders, and again when the graph changes", () => {
    const { rerender } = render(popover)
    expect(sent).toHaveBeenCalledTimes(1)
    rerender(popover)
    rerender(popover)
    expect(sent).toHaveBeenCalledTimes(1)
    act(() => useWorkflowStore.setState({ nodes: [upload(1), upload(2), upload(3), modify], edges: [wire(1), wire(2), wire(3)] }))
    expect(sent).toHaveBeenCalledTimes(2)
  })

  it("shows the rows that fit: 14 images sent past a 13-image limit leaves room for one of the two rows", () => {
    const { container } = render(popover)
    // 2 rows, 12 images beside them: 13 - 12 = 1 row fits.
    expect(container.textContent).toContain("2 of 1")
  })
})
