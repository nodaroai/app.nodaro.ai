import { describe, it, expect, vi, beforeEach, type Mock } from "vitest"
import { render, screen, fireEvent, cleanup } from "@testing-library/react"
import type { ComponentProps } from "react"
import type * as XyFlow from "@xyflow/react"
import type * as BaseNodeModule from "../base-node"
import type * as RunNodeButtonModule from "../run-node-button"
import type * as CachedImageModule from "@/components/ui/cached-image"
import type * as PopoverUi from "@/components/ui/popover"
import { IMAGE_MODEL_ROLE_DEFAULTS } from "@nodaro/shared/model-catalog"
import type { WorkflowState } from "@/hooks/use-workflow-store"
import type { GenerateImageData } from "@/types/nodes"
import { dataFactory, nodeProps } from "@/test-utils/typed-mocks"

const { workflowStore } = await vi.hoisted(() => import("@/test-utils/typed-mocks"))

// ---------------------------------------------------------------------------
// Mocks — all declared before component imports. Mirrors the scaffold in
// generate-image-node.test.tsx; only the workflow-store mock differs (spies
// instead of no-ops, so the "Try on <provider>" click can be asserted).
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

// One stable, mutable store object (zustand-shaped) so tests can assert on
// the spies and reset them between cases without re-mocking the module.
type StoreState = Pick<
  WorkflowState,
  | "selectNode"
  | "duplicateNode"
  | "newNodeIds"
  | "clearNewNode"
  | "nodes"
  | "edges"
  | "characterDefinitions"
  | "addCharacterDefinition"
  | "autoOpenEditorNodeId"
  | "setAutoOpenEditorNodeId"
  | "videoAutoplay"
  | "selectedNodeId"
> & {
  readonly updateNodeData: Mock<WorkflowState["updateNodeData"]>
  readonly runSingleNode: Mock<NonNullable<WorkflowState["runSingleNode"]>>
}
const store = vi.hoisted((): { state: StoreState } => ({
  state: {
    updateNodeData: vi.fn<WorkflowState["updateNodeData"]>(),
    runSingleNode: vi.fn<NonNullable<WorkflowState["runSingleNode"]>>(),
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
    selectedNodeId: null,
  },
}))
vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: workflowStore(store.state),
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
// Component import (after all mocks). `getModel` is the REAL @nodaro/shared
// catalog lookup — not mocked — so the label assertion below pins the actual
// catalog entry, not a stub.
// ---------------------------------------------------------------------------

import { GenerateImageNode } from "../generate-image-node"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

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
function renderNode({ data = generateImageData() }: { data?: GenerateImageData } = {}) {
  return render(<GenerateImageNode {...nodeProps({ id: "gen-img-1", type: "generate-image", data })} />)
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("GenerateImageNode — safety-block hint", () => {
  beforeEach(() => {
    cleanup()
    store.state.updateNodeData.mockReset()
    store.state.runSingleNode.mockReset()
  })

  it("failed + hint with suggestedProvider: shows the retried sentence and a fallback button; clicking swaps the provider and runs once", () => {
    renderNode({
      data: generateImageData({
        provider: "gpt-image-2",
        executionStatus: "failed",
        errorMessage: "Blocked by provider safety filter after retry",
        errorHint: {
          kind: "safety-block",
          class: "copyright",
          retried: true,
          suggestedProvider: "nano-banana-pro",
        },
      }),
    })

    expect(screen.getByText("Prohibited")).toBeInTheDocument()
    expect(
      screen.getByText(
        "The provider's safety filter blocked this output twice. It is not always consistent — try another model or adjust the prompt.",
      ),
    ).toBeInTheDocument()

    const button = screen.getByText("Try on Nano Banana Pro")
    expect(button).toBeInTheDocument()

    fireEvent.click(button)

    expect(store.state.updateNodeData).toHaveBeenCalledTimes(1)
    expect(store.state.updateNodeData).toHaveBeenCalledWith("gen-img-1", {
      provider: "nano-banana-pro",
      errorMessage: undefined,
      errorHint: undefined,
      executionStatus: "idle",
    })
    expect(store.state.runSingleNode).toHaveBeenCalledTimes(1)
    expect(store.state.runSingleNode).toHaveBeenCalledWith("gen-img-1")
  })

  it("failed + hint without suggestedProvider: shows the sentence but no fallback button", () => {
    renderNode({
      data: generateImageData({
        executionStatus: "failed",
        errorMessage: "Blocked by provider safety filter after retry",
        errorHint: {
          kind: "safety-block",
          class: "safety",
          retried: true,
        },
      }),
    })

    expect(screen.getByText("Prohibited")).toBeInTheDocument()
    expect(
      screen.getByText(
        "The provider's safety filter blocked this output twice. It is not always consistent — try another model or adjust the prompt.",
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText(/^Try on /)).not.toBeInTheDocument()
    expect(store.state.updateNodeData).not.toHaveBeenCalled()
    expect(store.state.runSingleNode).not.toHaveBeenCalled()
  })

  it("NODARO policy block whose reason says 'content policy' is NOT attributed to the provider", () => {
    // The legacy string sniff (`errorMessage.includes("content policy")`) used
    // to swallow our own verdict: the card rendered "The provider's safety
    // filter blocked this output" plus a "Try on <model>" button that would be
    // blocked identically. `isPolicyBlock` must be computed FIRST and excluded
    // from `isContentPolicy`. BaseNode's <NodePolicyOverlay> owns this case.
    renderNode({
      data: generateImageData({
        provider: "gpt-image-2",
        executionStatus: "failed",
        errorMessage: "Blocked by content policy: no public figures",
        errorHint: {
          kind: "policy-block",
          policyId: "sai-moderation",
          reason: "Blocked by content policy: no public figures",
          hookPoint: "result",
        },
      }),
    })

    expect(screen.queryByText("Prohibited")).not.toBeInTheDocument()
    expect(
      screen.queryByText("Blocked by provider safety filter. Try a different prompt or image."),
    ).not.toBeInTheDocument()
    expect(screen.queryByText(/^Try on /)).not.toBeInTheDocument()
    // ...and the failed block does not fall through to the red generic error
    // either — the overlay is the whole story for a policy block.
    expect(screen.queryByText("Failed")).not.toBeInTheDocument()
  })

  it("failed with only the legacy content-policy message: shows the old amber text, no button", () => {
    renderNode({
      data: generateImageData({
        executionStatus: "failed",
        errorMessage: "Content policy violation: prohibited content",
      }),
    })

    expect(screen.getByText("Prohibited")).toBeInTheDocument()
    expect(
      screen.getByText("Blocked by provider safety filter. Try a different prompt or image."),
    ).toBeInTheDocument()
    expect(screen.queryByText(/^Try on /)).not.toBeInTheDocument()
  })
})
