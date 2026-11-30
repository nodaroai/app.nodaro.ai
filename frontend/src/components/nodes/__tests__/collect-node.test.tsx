import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import type { ComponentProps } from "react"
import type * as XyFlow from "@xyflow/react"
import type { NodeProps } from "@xyflow/react"
import type * as PopoverUi from "@/components/ui/popover"
import type * as EditableNodeLabelModule from "@/components/nodes/editable-node-label"
import type * as BaseNodeModule from "@/components/nodes/base-node"
import type * as CachedImageModule from "@/components/ui/cached-image"
import type { WorkflowState } from "@/hooks/use-workflow-store"
import type { CollectNodeData, WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { dataFactory, nodeProps, workflowEdge, workflowNode } from "@/test-utils/typed-mocks"
import { CollectNode } from "../collect-node"

const { workflowStore } = await vi.hoisted(() => import("@/test-utils/typed-mocks"))

const updateNodeInternalsMock = vi.fn<ReturnType<typeof XyFlow.useUpdateNodeInternals>>()

vi.mock("@xyflow/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@xyflow/react")>()
  return {
    ...actual,
    Position: { Top: "top", Bottom: "bottom", Left: "left", Right: "right" },
    Handle: ({ type, position, id, style }: ComponentProps<typeof XyFlow.Handle>) => (
      <div
        data-testid={`handle-${type}-${id}`}
        data-type={type}
        data-position={position}
        data-background={style?.background}
        data-top={style?.top}
      />
    ),
    useUpdateNodeInternals: () => updateNodeInternalsMock,
    useConnection: vi.fn(() => ({ inProgress: false, fromHandle: null, fromNode: null })),
    useStore: vi.fn(() => 1),
  }
})

vi.mock("@/components/ui/popover", () => ({
  Popover: ({ children }: ComponentProps<typeof PopoverUi.Popover>) => <>{children}</>,
  PopoverAnchor: ({ children }: ComponentProps<typeof PopoverUi.PopoverAnchor>) => <>{children}</>,
  PopoverContent: () => null,
  PopoverTrigger: ({ children }: ComponentProps<typeof PopoverUi.PopoverTrigger>) => <>{children}</>,
}))

vi.mock("@/hooks/use-handle-connections", () => ({
  useHandleConnections: () => [],
}))

// `EditableNodeLabel` subscribes to React Flow's zustand store for a
// zoom-aware font-size floor. The test isn't wrapped in a
// `ReactFlowProvider`, so stub the component to a no-op render — these
// tests assert handle structure, not the label.
vi.mock("@/components/nodes/editable-node-label", () => ({
  EditableNodeLabel: ({ label }: ComponentProps<typeof EditableNodeLabelModule.EditableNodeLabel>) => (
    <span data-testid="editable-node-label">{label}</span>
  ),
}))

// CollectNode renders its functional handles through BaseNode's `handles`
// array; stub BaseNode (like loop-node.test) so the handles surface as
// `handle-<id>` testids without pulling in BaseNode's heavy dependencies.
vi.mock("@/components/nodes/base-node", () => ({
  BaseNode: ({ children, handles }: ComponentProps<typeof BaseNodeModule.BaseNode>) => (
    <div data-testid="base-node">
      {handles?.filter((h) => !h.external).map((h) => (
        <div
          key={`${h.type}-${h.id}`}
          data-testid={`handle-${h.type}-${h.id}`}
          data-type={h.type}
          data-position={h.position}
        />
      ))}
      {children}
    </div>
  ),
}))

vi.mock("@/components/ui/cached-image", () => ({
  CachedImage: ({ src }: ComponentProps<typeof CachedImageModule.CachedImage>) => <img data-testid="cached-image" src={src} alt="" />,
}))

const deleteEdgeMock = vi.fn<WorkflowState["deleteEdge"]>()

// Mutable per-test state ---
let mockNodes: WorkflowNode[] = []
let mockEdges: WorkflowEdge[] = []

// Getters: the factory runs before this file's own declarations, and each
// test swaps the arrays.
vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: workflowStore({
    get nodes() {
      return mockNodes
    },
    get edges() {
      return mockEdges
    },
    get deleteEdge() {
      return deleteEdgeMock
    },
  }),
}))

const collectData = dataFactory<CollectNodeData>({ label: "Collect", order: [] })

function renderNode(overrides: Partial<NodeProps> = {}) {
  return render(<CollectNode {...nodeProps({ id: "collect-1", type: "collect", data: collectData(), ...overrides })} />)
}

function resetMocks(nodes: WorkflowNode[] = [], edges: WorkflowEdge[] = []) {
  updateNodeInternalsMock.mockClear()
  deleteEdgeMock.mockClear()
  mockNodes = nodes
  mockEdges = edges
}

describe("CollectNode", () => {
  it("renders the 'in' target handle on the left", () => {
    resetMocks([workflowNode("collect-1", "collect", { label: "Collect", order: [] })])
    renderNode()
    const handle = screen.getByTestId("handle-target-in")
    expect(handle).toBeInTheDocument()
    expect(handle).toHaveAttribute("data-type", "target")
    expect(handle).toHaveAttribute("data-position", "left")
  })

  it("renders 'Connect inputs' hint when there are no incoming edges", () => {
    resetMocks([workflowNode("collect-1", "collect", { label: "Collect", order: [] })])
    renderNode()
    expect(screen.getByText("Connect inputs")).toBeInTheDocument()
  })

  it("renders singular connection count when N = 1", () => {
    resetMocks(
      [
        workflowNode("collect-1", "collect", { label: "Collect", order: [] }),
        workflowNode("tp-1", "text-prompt", { text: "hello" }),
      ],
      [
        workflowEdge("tp-1", "collect-1", { id: "e1", targetHandle: "in" }),
      ],
    )
    renderNode()
    expect(screen.getByText("1 connection")).toBeInTheDocument()
  })

  it("renders pluralized connection count when N > 1", () => {
    resetMocks(
      [
        workflowNode("collect-1", "collect", { label: "Collect", order: [] }),
        workflowNode("tp-1", "text-prompt", { text: "hello" }),
        workflowNode("tp-2", "text-prompt", { text: "world" }),
        workflowNode("gi-1", "generate-image", { generatedImageUrl: "https://x/img.png" }),
      ],
      [
        workflowEdge("tp-1", "collect-1", { id: "e1", targetHandle: "in" }),
        workflowEdge("tp-2", "collect-1", { id: "e2", targetHandle: "in" }),
        workflowEdge("gi-1", "collect-1", { id: "e3", targetHandle: "in" }),
      ],
    )
    renderNode()
    expect(screen.getByText("3 connections")).toBeInTheDocument()
  })

  // Collect's output contract is FIXED: all four lane pips exist on a bare
  // node so a flow can be wired in any order (build first, run later) and an
  // edge can never point at a missing handle.
  it("renders all four lane pips on a bare node with nothing wired", () => {
    resetMocks([workflowNode("collect-1", "collect", { label: "Collect", order: [] })])
    renderNode()
    expect(screen.getByTestId("handle-source-out-text")).toBeInTheDocument()
    expect(screen.getByTestId("handle-source-out-image")).toBeInTheDocument()
    expect(screen.getByTestId("handle-source-out-video")).toBeInTheDocument()
    expect(screen.getByTestId("handle-source-out-audio")).toBeInTheDocument()
  })

  it("places output handles on the right side as source handles", () => {
    resetMocks(
      [
        workflowNode("collect-1", "collect", { label: "Collect", order: [] }),
        workflowNode("tp-1", "text-prompt", { text: "hello" }),
      ],
      [workflowEdge("tp-1", "collect-1", { id: "e1", targetHandle: "in" })],
    )
    renderNode()
    const handle = screen.getByTestId("handle-source-out-text")
    expect(handle).toHaveAttribute("data-type", "source")
    expect(handle).toHaveAttribute("data-position", "right")
  })

  it("ignores edges to other target handles when computing connection count", () => {
    resetMocks(
      [
        workflowNode("collect-1", "collect", { label: "Collect", order: [] }),
        workflowNode("tp-1", "text-prompt", { text: "hello" }),
      ],
      [
        workflowEdge("tp-1", "collect-1", { id: "e1", targetHandle: "other" }),
      ],
    )
    renderNode()
    expect(screen.getByText("Connect inputs")).toBeInTheDocument()
  })

  it("calls updateNodeInternals when the handle set transitions from empty to populated", () => {
    resetMocks(
      [
        workflowNode("collect-1", "collect", { label: "Collect", order: [] }),
        workflowNode("tp-1", "text-prompt", { text: "hello" }),
      ],
      [workflowEdge("tp-1", "collect-1", { id: "e1", targetHandle: "in" })],
    )
    renderNode()
    expect(updateNodeInternalsMock).toHaveBeenCalledWith("collect-1")
  })

  // A wired-but-not-yet-run producer keeps its pip AND the body says the
  // node is waiting — the pre-run "no pip to drag from / pre-authored edge
  // invisible" bug class.
  it("keeps the lane pip and shows the waiting state for a wired producer without results", () => {
    resetMocks(
      [
        workflowNode("collect-1", "collect", { label: "Collect", order: [] }),
        workflowNode("gi-1", "generate-image", { label: "Cover", prompt: "x" }),
      ],
      [workflowEdge("gi-1", "collect-1", { id: "e1", targetHandle: "in" })],
    )
    renderNode()
    expect(screen.getByTestId("handle-source-out-image")).toBeInTheDocument()
    expect(screen.getByText("1 connection · waiting for results")).toBeInTheDocument()
  })

  it("renders the lane pip a pre-authored outgoing edge references", () => {
    resetMocks(
      [
        workflowNode("collect-1", "collect", { label: "Collect", order: [] }),
        workflowNode("downstream", "reduce", { label: "Reduce" }),
      ],
      [workflowEdge("collect-1", "downstream", { id: "e1", sourceHandle: "out-image", targetHandle: "in" })],
    )
    renderNode()
    expect(screen.getByTestId("handle-source-out-image")).toBeInTheDocument()
  })

  it("shows collected image thumbnails in the body once results exist", () => {
    resetMocks(
      [
        workflowNode("collect-1", "collect", { label: "Collect", order: [] }),
        workflowNode("gi-1", "generate-image", { generatedImageUrl: "https://x/a.png" }),
        workflowNode("gi-2", "generate-image", { generatedImageUrl: "https://x/b.png" }),
      ],
      [
        workflowEdge("gi-1", "collect-1", { id: "e1", targetHandle: "in" }),
        workflowEdge("gi-2", "collect-1", { id: "e2", targetHandle: "in" }),
      ],
    )
    renderNode()
    const thumbs = screen.getAllByTestId("cached-image")
    expect(thumbs).toHaveLength(2)
    expect(thumbs[0]).toHaveAttribute("src", "https://x/a.png")
    expect(thumbs[1]).toHaveAttribute("src", "https://x/b.png")
  })

  it("does NOT delete stale edges on initial mount (no prior handles)", () => {
    resetMocks(
      [
        workflowNode("collect-1", "collect", { label: "Collect", order: [] }),
        workflowNode("tp-1", "text-prompt", { text: "hello" }),
        workflowNode("downstream", "text-prompt", { text: "" }),
      ],
      [
        workflowEdge("tp-1", "collect-1", { id: "e1", targetHandle: "in" }),
        // Outgoing from collect on a handle that won't be in the new set
        workflowEdge("collect-1", "downstream", { id: "e2", sourceHandle: "out-video" }),
      ],
    )
    renderNode()
    expect(deleteEdgeMock).not.toHaveBeenCalled()
  })
})
