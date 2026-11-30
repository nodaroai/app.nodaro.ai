// A read-only template or tutorial canvas renders Camera Switch with edges of
// its own — they never enter the workflow store, and a tutorial never loads
// the viewer's availability. A wire on the Speaker map pip there must still
// draw the pip: the node reads the wire from React Flow's own store.
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, cleanup } from "@testing-library/react"
import { ReactFlowProvider, type Edge } from "@xyflow/react"
import type { ComponentProps } from "react"
import type * as BaseNodeModule from "../base-node"
import type * as HandleWithPopoverModule from "../handle-with-popover"
import { nodeProps } from "@/test-utils/typed-mocks"

const { workflowStore } = await vi.hoisted(() => import("@/test-utils/typed-mocks"))

const m = vi.hoisted(() => ({ popoverHandles: [] as string[] }))

vi.mock("../base-node", () => ({ BaseNode: ({ children }: ComponentProps<typeof BaseNodeModule.BaseNode>) => <div>{children}</div> }))
vi.mock("../handle-with-popover", () => ({
  HandleWithPopover: ({ handleId, type }: ComponentProps<typeof HandleWithPopoverModule.HandleWithPopover>) => {
    if (type === "target") m.popoverHandles.push(handleId)
    return null
  },
}))
vi.mock("../node-quick-strip", () => ({ NodeQuickStrip: () => null }))
vi.mock("../editable-node-label", () => ({ EditableNodeLabel: () => null }))
vi.mock("../node-job-progress", () => ({ NodeJobProgress: () => null }))
vi.mock("@/components/ui/json-tree", () => ({ JsonTree: () => null }))
vi.mock("@/hooks/use-model-credit-cost", () => ({ useModelCredits: () => 10 }))
// The workflow store is empty: no nodes, no edges.
vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: workflowStore({ updateNodeData: () => {}, nodes: [], edges: [] }),
}))

import { CameraSwitchNode } from "../camera-switch-node"

function renderOnCanvas(edges: Edge[]) {
  m.popoverHandles = []
  render(
    <ReactFlowProvider initialEdges={edges}>
      <CameraSwitchNode {...nodeProps({ id: "cs", type: "camera-switch", data: { label: "Camera Switch" } })} />
    </ReactFlowProvider>,
  )
}

describe("Camera Switch reads its Speaker map wire from the canvas's own edges", () => {
  afterEach(() => cleanup())

  it("a canvas wire on the pip draws it, with no availability loaded and nothing in the workflow store", () => {
    renderOnCanvas([{ id: "e1", source: "sm", sourceHandle: "json", target: "cs", targetHandle: "speakerMap" }])
    expect(m.popoverHandles).toContain("speakerMap")
  })

  it("without a wire, the withheld pip is not drawn", () => {
    renderOnCanvas([{ id: "e1", source: "ep", sourceHandle: "edl", target: "cs", targetHandle: "edl" }])
    expect(m.popoverHandles).toEqual(["edl", "transcript"])
  })
})
