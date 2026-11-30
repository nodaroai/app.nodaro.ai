import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import type { ComponentProps } from "react"
import type * as XyFlow from "@xyflow/react"
import type * as BaseNodeModule from "../base-node"
import type * as RunNodeButtonModule from "../run-node-button"
import type * as CachedImageModule from "@/components/ui/cached-image"
import type * as PopoverUi from "@/components/ui/popover"
import { IMAGE_MODEL_ROLE_DEFAULTS } from "@nodaro/shared/model-catalog"
import type { GenerateImageData } from "@/types/nodes"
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
      <div data-testid={`handle-${id}`} data-type={type} data-position={position} />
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
          key={h.id}
          data-testid={`handle-${h.id}`}
          data-type={h.type}
          data-position={h.position}
        />
      ))}
      {children}
    </div>
  ),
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
      characterDefinitions: [],
      addCharacterDefinition: () => {},
      autoOpenEditorNodeId: null,
      setAutoOpenEditorNodeId: () => {},
      videoAutoplay: false,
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

vi.mock("@/ee/hooks/use-providers-credits-sum", () => ({
  useProvidersCreditsSum: () => 0,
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

vi.mock("@/components/editor/canvas-zoom-context", () => ({
  useCanvasZoom: () => ({ zoom: 1 }),
}))

vi.mock("@/components/editor/extract-references-modal", () => ({
  ExtractReferencesModal: () => null,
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

// The result-info pill fetches the job's input_data via React Query; stub the
// hook so the node test stays isolated from network + QueryClientProvider.
// The pure patch-builder keeps its real implementation (tested separately).
vi.mock("@/hooks/use-result-generation-settings", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("@/hooks/use-result-generation-settings")
  >()
  return {
    ...actual,
    useResultGenerationSettings: () => ({ data: undefined, isLoading: false }),
  }
})

// ---------------------------------------------------------------------------
// Component import (after all mocks)
// ---------------------------------------------------------------------------

import { GenerateImageNode } from "../generate-image-node"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** A result's `timestamp` (required by `GeneratedResult`; the node never reads it). */
const RESULT_TIME = "2026-08-03T00:00:00.000Z"

// A node with nothing set: each field `GenerateImageData` requires holds the
// value the node reads the same as the field left out.
const generateImageData = dataFactory<GenerateImageData>({
  label: "Generate Image",
  // required by GenerateImageData, absent from this test's defaults: the empty
  // values (an empty aspect ratio reads as none) and the provider the node
  // falls back to without one.
  prompt: "",
  provider: IMAGE_MODEL_ROLE_DEFAULTS.general,
  style: "",
  aspectRatio: "",
  negativePrompt: "",
  fieldMappings: {},
  // required by GenerateImageData, absent from generate-image's defaultData
  model: "",
})

/** Renders the node with `data` in place of the defaults (not merged over them). */
function renderNode({ id = "gen-img-1", data = generateImageData() }: { id?: string; data?: GenerateImageData } = {}) {
  return render(<GenerateImageNode {...nodeProps({ id, type: "generate-image", data })} />)
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("GenerateImageNode", () => {
  it("renders with empty data and shows placeholder icon", () => {
    renderNode()
    expect(screen.getByTestId("base-node")).toBeInTheDocument()
  })

  it("renders with generatedImageUrl and shows CachedImage", () => {
    renderNode({
      data: generateImageData({
        generatedImageUrl: "https://example.com/img.png",
      }),
    })
    const img = screen.getByTestId("cached-image")
    expect(img).toBeInTheDocument()
    expect(img).toHaveAttribute("src", "https://example.com/img.png")
  })

  it("renders active image with multiple generatedResults", () => {
    renderNode({
      data: generateImageData({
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
      data: generateImageData({ executionStatus: "running" }),
    })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-is-running", "true")
    const baseNode = screen.getByTestId("base-node")
    expect(baseNode.querySelector(".animate-spin")).toBeInTheDocument()
  })

  it("shows error message when failed", () => {
    renderNode({
      data: generateImageData({
        executionStatus: "failed",
        errorMessage: "API error",
      }),
    })
    expect(screen.getByText("Failed")).toBeInTheDocument()
    expect(screen.getByText("API error")).toBeInTheDocument()
  })

  it("passes correct category to BaseNode", () => {
    renderNode()
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-category", "ai")
  })

  it("passes node id to BaseNode", () => {
    renderNode({ id: "gen-42" })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-id", "gen-42")
  })

  it("has correct handles (v2.1: 6 typed inputs + Settings + image output)", () => {
    renderNode()
    for (const id of ["prompt", "negative", "references", "assets", "elements", "look", "settings"]) {
      const h = screen.getByTestId(`handle-${id}`)
      expect(h).toHaveAttribute("data-type", "target")
      expect(h).toHaveAttribute("data-position", "left")
    }
    const imageHandle = screen.getByTestId("handle-image")
    expect(imageHandle).toHaveAttribute("data-type", "source")
    expect(imageHandle).toHaveAttribute("data-position", "right")
  })
})
