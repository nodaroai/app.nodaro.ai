import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import type { ComponentProps } from "react"
import type * as XyFlow from "@xyflow/react"
import type * as BaseNodeModule from "../base-node"
import type * as RunNodeButtonModule from "../run-node-button"
import type * as CachedImageModule from "@/components/ui/cached-image"
import type * as PopoverUi from "@/components/ui/popover"
import type { ImageToImageData } from "@/types/nodes"
import { dataFactory, nodeProps } from "@/test-utils/typed-mocks"

const { workflowStoreSplit } = await vi.hoisted(() => import("@/test-utils/typed-mocks-nodes"))

// ---------------------------------------------------------------------------
// Mocks — all declared before component imports
// ---------------------------------------------------------------------------

vi.mock("@xyflow/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@xyflow/react")>()
  return {
    ...actual,
    Handle: ({ type, position, id }: ComponentProps<typeof XyFlow.Handle>) => (
      <div data-testid={`handle-${type}-${id}`} data-type={type} data-position={position} />
    ),
    NodeResizer: () => null,
    NodeToolbar: ({ children }: ComponentProps<typeof XyFlow.NodeToolbar>) => <div data-testid="node-toolbar">{children}</div>,
    useStore: vi.fn(() => 1),
    useNodeId: vi.fn(() => "test-node"),
    useReactFlow: vi.fn(() => ({ getNodes: vi.fn(() => []), getEdges: vi.fn(() => []), setNodes: vi.fn(), setEdges: vi.fn() })),
    useUpdateNodeInternals: vi.fn(() => vi.fn()),
    useConnection: vi.fn(() => ({ inProgress: false, fromHandle: null, fromNode: null })),
  }
})

vi.mock("../base-node", () => ({
  BaseNode: ({ children, label, category, credits, id, isRunning, handles }: ComponentProps<typeof BaseNodeModule.BaseNode>) => (
    <div
      data-testid="base-node"
      data-label={label}
      data-category={category}
      data-credits={credits}
      data-id={id}
      data-is-running={isRunning}
    >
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

vi.mock("@/components/ui/popover", () => ({
  Popover: ({ children }: ComponentProps<typeof PopoverUi.Popover>) => <>{children}</>,
  PopoverAnchor: ({ children }: ComponentProps<typeof PopoverUi.PopoverAnchor>) => <>{children}</>,
  PopoverContent: () => null,
  PopoverTrigger: ({ children }: ComponentProps<typeof PopoverUi.PopoverTrigger>) => <>{children}</>,
}))

vi.mock("@/hooks/use-handle-connections", () => ({
  useHandleConnections: () => [],
}))

vi.mock("../run-node-button", () => ({
  RunNodeButton: (props: ComponentProps<typeof RunNodeButtonModule.RunNodeButton>) => (
    <div data-testid="run-node-button" data-credits={props.credits} data-node-id={props.nodeId} />
  ),
}))

vi.mock("lucide-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("lucide-react")>()
  return { ...actual }
})

vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: workflowStoreSplit(
    {
      updateNodeData: () => {},
      runSingleNode: () => {},
      selectNode: () => {},
      duplicateNode: () => {},
      newNodeIds: new Set<string>(),
      clearNewNode: () => {},
      nodes: [],
      edges: [],
    },
    { nodes: [], edges: [] },
  ),
}))

vi.mock("@/ee/hooks/use-model-credits", () => ({
  useModelCredits: () => 1,
}))

vi.mock("@/components/editor/config-panels/helpers", () => ({
  buildCreditModelIdentifier: vi.fn(() => "nano-banana"),
}))

vi.mock("@/components/editor/media-preview-modal", () => ({
  MediaPreviewModal: () => null,
}))

vi.mock("@/components/ui/delete-confirmation-dialog", () => ({
  DeleteConfirmationDialog: () => null,
}))

vi.mock("@/components/ui/cached-image", () => ({
  CachedImage: (props: ComponentProps<typeof CachedImageModule.CachedImage>) => (
    <img data-testid="cached-image" src={props.src} alt={props.alt} />
  ),
}))

vi.mock("@/components/editor/save-to-library-button", () => ({
  SaveToLibraryButton: () => null,
}))

// ---------------------------------------------------------------------------
// Component import (after all mocks)
// ---------------------------------------------------------------------------

import { ImageToImageNode } from "../image-to-image-node"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** A result's `timestamp` (required by `GeneratedResult`; the node never reads it). */
const RESULT_TIME = "2026-08-03T00:00:00.000Z"

const imageToImageData = dataFactory<ImageToImageData>({
  label: "Image to Image",
  // required by ImageToImageData, absent from image-to-image's defaultData
  // (the node has no definition, so no defaultData). The provider is one that
  // takes no mask (as a node with none draws no mask input; the node's own
  // fallback model takes one) and is no Kling Image 4 (no input graph): the
  // mask tests set their own.
  prompt: "",
  provider: "nano-banana",
  fieldMappings: {},
})

/** Renders the node with `data` in place of the defaults (not merged over them). */
function renderNode({ id = "i2i-1", data = imageToImageData() }: { id?: string; data?: ImageToImageData } = {}) {
  return render(<ImageToImageNode {...nodeProps({ id, type: "image-to-image", data })} />)
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("ImageToImageNode", () => {
  it("renders with empty data and shows placeholder icon", () => {
    renderNode()
    expect(screen.getByTestId("base-node")).toBeInTheDocument()
  })

  it("renders with generatedImageUrl and shows CachedImage", () => {
    renderNode({
      data: imageToImageData({
        generatedImageUrl: "https://example.com/transformed.png",
      }),
    })
    const img = screen.getByTestId("cached-image")
    expect(img).toBeInTheDocument()
    expect(img).toHaveAttribute("src", "https://example.com/transformed.png")
  })

  it("renders active image with multiple generatedResults", () => {
    renderNode({
      data: imageToImageData({
        generatedResults: [
          { url: "https://example.com/a.png", jobId: "j1", timestamp: RESULT_TIME },
          { url: "https://example.com/b.png", jobId: "j2", timestamp: RESULT_TIME },
          { url: "https://example.com/c.png", jobId: "j3", timestamp: RESULT_TIME },
        ],
        activeResultIndex: 0,
        generatedImageUrl: "https://example.com/a.png",
      }),
    })
    // Active image is shown (thumbnails are hidden by default, toggled via button)
    const images = screen.getAllByTestId("cached-image")
    expect(images.length).toBeGreaterThanOrEqual(1)
  })

  it("shows spinner when running", () => {
    renderNode({
      data: imageToImageData({ executionStatus: "running" }),
    })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-is-running", "true")
    const baseNode = screen.getByTestId("base-node")
    expect(baseNode.querySelector(".animate-spin")).toBeInTheDocument()
  })

  it("shows error message when failed", () => {
    renderNode({
      data: imageToImageData({
        executionStatus: "failed",
        errorMessage: "Model unavailable",
      }),
    })
    expect(screen.getByText("Model unavailable")).toBeInTheDocument()
  })

  it("passes correct category to BaseNode", () => {
    renderNode()
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-category", "ai")
  })

  it("passes node id to BaseNode", () => {
    renderNode({ id: "i2i-77" })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-id", "i2i-77")
  })

  it("has correct handles (image target + image source)", () => {
    renderNode()
    const imageTarget = screen.getByTestId("handle-target-image")
    expect(imageTarget).toHaveAttribute("data-type", "target")
    expect(imageTarget).toHaveAttribute("data-position", "left")

    const imageSource = screen.getByTestId("handle-source-image")
    expect(imageSource).toHaveAttribute("data-type", "source")
    expect(imageSource).toHaveAttribute("data-position", "right")
  })

  // The mask input (a Paint Mask or Generate Mask wired in) is drawn only for
  // the models that take a mask of their own (`I2I_MASK_SUPPORT`).
  for (const provider of ["gpt-image-2-6-flare-i2i", "gpt-image-2-6-sunburst-i2i", "ideogram-edit", "flux-fill"] as const) {
    it(`${provider}: draws the mask input`, () => {
      renderNode({ data: imageToImageData({ provider }) })
      expect(screen.getAllByTestId("handle-target-mask").length).toBeGreaterThan(0)
    })
  }

  for (const provider of ["gpt-image-2-6-economy-i2i", "gpt-image-2-5-flare-i2i", "nano-banana"] as const) {
    it(`${provider}: no mask input`, () => {
      renderNode({ data: imageToImageData({ provider }) })
      expect(screen.queryAllByTestId("handle-target-mask")).toHaveLength(0)
    })
  }
})
