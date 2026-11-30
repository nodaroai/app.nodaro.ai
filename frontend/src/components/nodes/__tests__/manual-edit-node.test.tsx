import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import type { ComponentProps } from "react"
import type * as XyFlow from "@xyflow/react"
import type { NodeProps } from "@xyflow/react"
import type * as PopoverUi from "@/components/ui/popover"
import type * as BaseNodeModule from "../base-node"
import type * as CachedImageModule from "@/components/ui/cached-image"
import type { ManualEditData } from "@/types/nodes"
import { dataFactory, nodeProps } from "@/test-utils/typed-mocks"
import { ManualEditNode } from "../manual-edit-node"

const { workflowStore } = await vi.hoisted(() => import("@/test-utils/typed-mocks"))

vi.mock("@xyflow/react", () => ({
  Position: { Top: "top", Bottom: "bottom", Left: "left", Right: "right" },
  Handle: ({ type, position, id }: ComponentProps<typeof XyFlow.Handle>) => (
    <div data-testid={`handle-${type}-${id}`} data-type={type} data-position={position} />
  ),
  NodeResizer: () => null,
  useStore: vi.fn(() => 1),
  useNodeId: vi.fn(() => "test-node"),
  useUpdateNodeInternals: vi.fn(() => () => {}),
  useConnection: vi.fn(() => ({ inProgress: false, fromHandle: null, fromNode: null })),
}))

vi.mock("@/components/ui/popover", () => ({
  Popover: ({ children }: ComponentProps<typeof PopoverUi.Popover>) => <>{children}</>,
  PopoverAnchor: ({ children }: ComponentProps<typeof PopoverUi.PopoverAnchor>) => <>{children}</>,
  PopoverContent: () => null,
  PopoverTrigger: ({ children }: ComponentProps<typeof PopoverUi.PopoverTrigger>) => <>{children}</>,
}))

vi.mock("@/hooks/use-handle-connections", () => ({
  useHandleConnections: () => [],
}))

vi.mock("../base-node", () => ({
  BaseNode: ({ children, label, category, credits, id, isRunning }: ComponentProps<typeof BaseNodeModule.BaseNode>) => (
    <div data-testid="base-node" data-label={label} data-category={category} data-credits={credits} data-id={id} data-is-running={isRunning}>
      {children}
    </div>
  ),
}))

vi.mock("lucide-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("lucide-react")>()
  return { ...actual }
})

vi.mock("../run-node-button", () => ({
  RunNodeButton: () => <div data-testid="run-node-button" />,
}))

vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: workflowStore({
    updateNodeData: () => {},
    runSingleNode: () => {},
    videoAutoplay: false,
    nodes: [],
    edges: [],
  }),
}))

vi.mock("@/ee/hooks/use-model-credits", () => ({ useModelCredits: () => 0 }))
vi.mock("@/hooks/use-full-resolution", () => ({ useFullResolution: () => false }))
vi.mock("@/components/editor/media-preview-modal", () => ({ MediaPreviewModal: () => null }))
vi.mock("@/components/ui/delete-confirmation-dialog", () => ({ DeleteConfirmationDialog: () => null }))
vi.mock("@/components/ui/cached-image", () => ({
  CachedImage: ({ alt, ...props }: ComponentProps<typeof CachedImageModule.CachedImage>) => <img alt={alt} {...props} />,
}))
vi.mock("@/lib/utils", () => ({ computeDeleteResultUpdates: () => ({}), cn: (...args: unknown[]) => args.filter(Boolean).join(" ") }))

vi.mock("./editable-node-label", () => ({
  EditableNodeLabel: () => <div data-testid="editable-label" />,
}))
vi.mock("./handle-icon", () => ({
  HandleIcon: () => null,
}))

const manualEditData = dataFactory<ManualEditData>({
  label: "Manual Edit",
  // required by ManualEditData, absent from this test's defaults: {} as in the manual-edit node's defaultData
  fieldMappings: {},
})

// `data` replaces the default whole, as before.
function renderNode(overrides: Partial<NodeProps> & { data?: ManualEditData } = {}) {
  return render(
    <ManualEditNode {...nodeProps({ id: "node-1", type: "manual-edit", data: manualEditData(), selected: false, ...overrides })} />,
  )
}

describe("ManualEditNode", () => {
  it("renders without crashing", () => {
    renderNode()
    expect(screen.getByTestId("base-node")).toBeInTheDocument()
  })

  it("passes correct category", () => {
    renderNode()
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-category", "processing")
  })

  it("shows idle placeholder", () => {
    renderNode()
    const dashed = document.querySelector(".border-dashed")
    expect(dashed).toBeInTheDocument()
  })

  it("shows spinner when running", () => {
    renderNode({
      data: manualEditData({ executionStatus: "running" }),
    })
    const spinner = document.querySelector(".animate-spin")
    expect(spinner).toBeInTheDocument()
  })

  it("shows awaiting-user state", () => {
    renderNode({
      data: manualEditData({ executionStatus: "awaiting-user" }),
    })
    expect(screen.getByText("Awaiting Edit")).toBeInTheDocument()
  })

  it("shows Failed when failed", () => {
    renderNode({
      data: manualEditData({ executionStatus: "failed" }),
    })
    expect(screen.getByText("Failed")).toBeInTheDocument()
  })
})
