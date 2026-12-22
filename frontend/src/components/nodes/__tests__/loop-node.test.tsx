import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import type { ComponentProps } from "react"
import type * as XyFlow from "@xyflow/react"
import type { NodeProps } from "@xyflow/react"
import type * as EditableNodeLabelModule from "../editable-node-label"
import type * as HandleIconModule from "../handle-icon"
import type * as HandleWithPopoverModule from "../handle-with-popover"
import type * as BaseNodeModule from "../base-node"
import type * as CachedImageModule from "@/components/ui/cached-image"
import { nodeProps } from "@/test-utils/typed-mocks"
import { LoopNode } from "../loop-node"

const { workflowStoreSplit } = await vi.hoisted(() => import("@/test-utils/typed-mocks-nodes"))

vi.mock("@xyflow/react", () => ({
  Position: { Top: "top", Bottom: "bottom", Left: "left", Right: "right" },
  Handle: ({ type, position, id }: ComponentProps<typeof XyFlow.Handle>) => (
    <div data-testid={`handle-${id}`} data-type={type} data-position={position} />
  ),
  NodeResizer: () => null,
  useStore: vi.fn(() => 1),
  useNodeId: vi.fn(() => "test-node"),
  useUpdateNodeInternals: vi.fn(() => () => {}),
}))

vi.mock("../editable-node-label", () => ({
  EditableNodeLabel: ({ label }: ComponentProps<typeof EditableNodeLabelModule.EditableNodeLabel>) => <div data-testid="editable-node-label">{label}</div>,
}))

vi.mock("../handle-icon", () => ({
  HandleIcon: ({ label }: ComponentProps<typeof HandleIconModule.HandleIcon>) => (
    <div data-testid="handle-icon" data-label={label ?? ""}>
      {label && <span data-testid="handle-icon-label">{label}</span>}
    </div>
  ),
}))

vi.mock("../handle-with-popover", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../handle-with-popover")>()),
  HandleWithPopover: ({ handleId, label, type }: ComponentProps<typeof HandleWithPopoverModule.HandleWithPopover>) => (
    <div data-testid={`handle-with-popover-${handleId}`} data-label={label ?? ""} data-type={type}>
      {label && <span data-testid="handle-with-popover-label">{label}</span>}
    </div>
  ),
}))

vi.mock("../base-node", () => ({
  BaseNode: ({ children, label, category, credits, id, isRunning, handles }: ComponentProps<typeof BaseNodeModule.BaseNode>) => (
    <div data-testid="base-node" data-label={label} data-category={category} data-credits={credits} data-id={id} data-is-running={isRunning}>
      {handles?.map((h) => <div key={h.id} data-testid={`handle-${h.id}`} data-type={h.type} />)}
      {children}
    </div>
  ),
}))

vi.mock("lucide-react", () => {
  const I = (p: Record<string, unknown>) => <span data-testid="mock-icon" {...p} />
  return { Braces: I, List: I, Copy: I, Download: I, Expand: I, Type: I, Table2: I, Info: I, Film: I, Image: I, Music: I, Plus: I, GripVertical: I, Link: I, Loader2: I, Upload: I, X: I }
})

vi.mock("../run-node-button", () => ({
  RunNodeButton: () => <div data-testid="run-node-button" />,
}))

vi.mock("@/hooks/use-workflow-store", () => ({
  EXECUTION_DATA_KEYS: new Set(["executionStatus"]),
  useWorkflowStore: workflowStoreSplit(
    {
      runFromHere: () => {},
      updateNodeData: () => {},
      edges: [],
      loadGeneration: 0,
    },
    { nodes: [], edges: [] },
  ),
}))

vi.mock("@/hooks/use-file-upload", () => ({
  useFileUpload: () => ({
    upload: vi.fn(),
    uploadId: "loop-1",
    isUploading: false,
    progress: null,
    failedFile: null,
    cancel: vi.fn(),
    retry: vi.fn(),
    uploadError: null,
    clearError: vi.fn(),
    storageExceeded: { exceeded: false, usedBytes: 0, quotaBytes: 0, tier: "" },
    clearStorageExceeded: vi.fn(),
  }),
}))

vi.mock("@/ee/components/credits/StorageExceededModal", () => ({
  StorageExceededModal: () => null,
}))

vi.mock("@/components/ui/cached-image", () => ({
  CachedImage: ({ src }: ComponentProps<typeof CachedImageModule.CachedImage>) => <img data-testid="cached-image" src={src} alt="" />,
}))

// `data` replaces the default whole. It stays loose: two cases pass an older
// shape (rows as objects, columns with no id or type) that LoopNodeData rejects.
function renderNode(overrides: Partial<NodeProps> = {}) {
  return render(
    <LoopNode {...nodeProps({ id: "node-1", type: "list", data: { label: "Table", columns: [], rows: [] }, selected: false, ...overrides })} />,
  )
}

describe("LoopNode", () => {
  it("renders without crashing", () => {
    renderNode()
    expect(screen.getByTestId("base-node")).toBeInTheDocument()
  })

  it("passes correct label", () => {
    renderNode()
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-label", "Table")
  })

  it("passes correct category", () => {
    renderNode()
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-category", "input")
  })

  it("passes correct credits", () => {
    renderNode()
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-credits", "0")
  })

  it("shows 'Click to configure...' when no columns", () => {
    renderNode()
    expect(screen.getByText("Click to configure...")).toBeInTheDocument()
  })

  it("shows row x col count when columns exist", () => {
    renderNode({
      data: {
        label: "Table",
        columns: [
          { name: "A", handleId: "col_a" },
          { name: "B", handleId: "col_b" },
        ],
        rows: [
          { col_a: "1", col_b: "2" },
          { col_a: "3", col_b: "4" },
        ],
      },
    })
    expect(screen.getByText(/2 rows/)).toBeInTheDocument()
  })

  it("renders handle for each column", () => {
    renderNode({
      data: {
        label: "Table",
        columns: [
          { name: "A", handleId: "col_a" },
          { name: "B", handleId: "col_b" },
        ],
        rows: [
          { col_a: "1", col_b: "2" },
          { col_a: "3", col_b: "4" },
        ],
      },
    })
    expect(screen.getByTestId("handle-col_a")).toBeInTheDocument()
    expect(screen.getByTestId("handle-col_b")).toBeInTheDocument()
  })

  // Default view policy: a media-typed table WITH content opens in the data
  // view (the user typed the column as image/video/audio to SEE it); empty
  // media tables, pure-text tables, and an explicit showData:false keep the
  // compact info view. Rendering is display-only — it never executes anything.
  describe("default data view for media tables", () => {
    const imageCols = [{ id: "1", name: "Shot", handleId: "col_a", type: "image-url" }]

    it("shows images by default when an image column has content", () => {
      renderNode({
        data: { label: "Table", columns: imageCols, rows: [["https://cdn.example/a.png"]] },
      })
      expect(screen.getByTestId("cached-image")).toBeInTheDocument()
    })

    it("keeps the info view when the image column is empty", () => {
      renderNode({
        data: { label: "Table", columns: imageCols, rows: [[""]] },
      })
      expect(screen.queryByTestId("cached-image")).not.toBeInTheDocument()
      expect(screen.getByText(/1 row/)).toBeInTheDocument()
    })

    it("keeps the info view for text tables with content", () => {
      renderNode({
        data: {
          label: "Table",
          columns: [
            { id: "1", name: "Prompt", handleId: "col_a", type: "text" },
            { id: "2", name: "Style", handleId: "col_b", type: "text" },
          ],
          rows: [["hello", "world"]],
        },
      })
      expect(screen.getByText(/1 row/)).toBeInTheDocument()
    })

    it("respects an explicit showData:false over the media default", () => {
      renderNode({
        data: { label: "Table", columns: imageCols, rows: [["https://cdn.example/a.png"]], showData: false },
      })
      expect(screen.queryByTestId("cached-image")).not.toBeInTheDocument()
      expect(screen.getByText(/1 row/)).toBeInTheDocument()
    })
  })

  it("renders column-name labels next to source handles", () => {
    renderNode({
      data: {
        label: "Table",
        columns: [
          { id: "1", name: "Prompt", handleId: "col_a", type: "text" },
          { id: "2", name: "Hero image", handleId: "col_b", type: "image-url" },
          { id: "3", name: "Music style", handleId: "col_c", type: "text" },
        ],
        rows: [["a", "b", "c"]],
      },
    })
    const handleLabels = screen
      .getAllByTestId("handle-with-popover-label")
      .map((el) => el.textContent)
    expect(handleLabels).toContain("Prompt")
    expect(handleLabels).toContain("Hero image")
    expect(handleLabels).toContain("Music style")
  })
})
