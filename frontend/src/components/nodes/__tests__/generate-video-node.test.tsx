import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import type { ComponentProps } from "react"
import type * as XyFlow from "@xyflow/react"
import type * as BaseNodeModule from "../base-node"
import type * as HandleWithPopoverModule from "../handle-with-popover"
import type * as EditableNodeLabelModule from "../editable-node-label"
import type * as QuickToolbarModule from "../generate-video-quick-toolbar"
import type * as NodeJobProgressModule from "../node-job-progress"
import type * as CachedImageModule from "@/components/ui/cached-image"
import type * as ModelCreditsModule from "@/ee/hooks/use-model-credits"
import type { GenerateVideoNodeData, WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { dataFactory, nodeProps, workflowEdge, workflowNode } from "@/test-utils/typed-mocks"

const { workflowStoreSplit } = await vi.hoisted(() => import("@/test-utils/typed-mocks-nodes"))

// ---------------------------------------------------------------------------
// Mocks — all declared before component imports
// ---------------------------------------------------------------------------

// The graph the store holds (a test may wire clips in), and the price ids the
// node asked for, newest last.
const graph = vi.hoisted(
  (): {
    nodes: WorkflowNode[]
    edges: WorkflowEdge[]
    creditIds: Parameters<typeof ModelCreditsModule.useModelCredits>[0][]
  } => ({ nodes: [], edges: [], creditIds: [] }),
)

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
    useUpdateNodeInternals: vi.fn(() => vi.fn()),
    useConnection: vi.fn(() => ({ inProgress: false, fromHandle: null, fromNode: null })),
    useReactFlow: vi.fn(() => ({
      getNodes: vi.fn(() => []),
      getEdges: vi.fn(() => []),
      setNodes: vi.fn(),
      setEdges: vi.fn(),
    })),
  }
})

vi.mock("../base-node", () => ({
  BaseNode: ({ children, label, category, credits, id, isRunning, handles, topToolbarContent, rawToolbarContent, bottomToolbarContent }: ComponentProps<typeof BaseNodeModule.BaseNode>) => (
    <div
      data-testid="base-node"
      data-label={label}
      data-category={category}
      data-credits={credits}
      data-id={id}
      data-is-running={String(isRunning)}
    >
      {handles?.map((h) => (
        <div
          key={h.id}
          data-testid={`handle-config-${h.id}`}
          data-type={h.type}
          data-position={h.position}
          data-handle-top={h.customStyle?.top}
          data-external={String(!!h.external)}
        />
      ))}
      {topToolbarContent}
      {rawToolbarContent}
      {bottomToolbarContent}
      {children}
    </div>
  ),
}))

vi.mock("../handle-with-popover", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../handle-with-popover")>()),
  HandleWithPopover: (props: ComponentProps<typeof HandleWithPopoverModule.HandleWithPopover>) => (
    <div
      data-testid={`pip-${props.handleId}`}
      data-type={props.type}
      data-position={props.position}
      data-top={props.top}
      data-side={props.side}
      data-color={props.color}
      data-label={props.label}
      data-order-matters={String(!!props.orderMatters)}
    />
  ),
}))

// The real handle-with-popover (loaded via importOriginal above to keep
// HANDLE_COLORS/TEXT_HANDLE_COLOR real) statically imports MissingRefsChip,
// which transitively pulls config-panels/model-options (real @nodaro/shared
// registries this file deliberately mocks). Stub it — the chip is covered by
// its own test (missing-refs-chip.test.tsx) and this file stubs the
// HandleWithPopover component itself anyway, so the chip never renders here.
vi.mock("../missing-refs-chip", () => ({ MissingRefsChip: () => null }))

vi.mock("../editable-node-label", () => ({
  EditableNodeLabel: ({ label }: ComponentProps<typeof EditableNodeLabelModule.EditableNodeLabel>) => <div data-testid="editable-label">{label}</div>,
}))

vi.mock("../generate-video-quick-toolbar", () => ({
  GenerateVideoQuickToolbar: (props: ComponentProps<typeof QuickToolbarModule.GenerateVideoQuickToolbar>) => (
    <div data-testid="quick-toolbar" data-credits={String(props.credits ?? "")} />
  ),
}))

vi.mock("../node-job-progress", () => ({
  NodeJobProgress: ({ progress }: ComponentProps<typeof NodeJobProgressModule.NodeJobProgress>) => (
    <div data-testid="node-job-progress" data-progress={String(progress ?? "")} />
  ),
}))

// Stub the result-info pill: it transitively imports config-panels/model-options
// (which pulls real @nodaro/shared registries this file deliberately mocks),
// and it's covered by its own test (generate-video-result-info.test.tsx). The
// node test only cares that the node renders, not the pill internals.
vi.mock("../generate-video-result-info", () => ({
  GenerateVideoResultInfo: () => <div data-testid="result-info-pill" />,
}))
// The Draft badge reads the result's job (React Query) — covered with the
// quick-config / panel draft tests; the node test only checks it renders.
vi.mock("../seedance-draft-result-badge", () => ({
  SeedanceDraftResultBadge: () => null,
}))

vi.mock("lucide-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("lucide-react")>()
  return { ...actual }
})

vi.mock("@/hooks/use-workflow-store", () => ({
  // The graph's arrays are read each time: a change replaces them, as the real store does.
  useWorkflowStore: workflowStoreSplit(
    {
      updateNodeData: () => {},
      runSingleNode: () => {},
      selectNode: () => {},
      openFreeCut: () => {},
      get nodes() { return graph.nodes },
      get edges() { return graph.edges },
      videoAutoplay: false,
      selectedNodeId: null,
    },
    { get nodes() { return graph.nodes }, get edges() { return graph.edges } },
  ),
}))

vi.mock("@/ee/hooks/use-model-credits", () => ({
  useModelCredits: (...[id]: Parameters<typeof ModelCreditsModule.useModelCredits>) => {
    graph.creditIds.push(id)
    return 25
  },
}))

vi.mock("@/hooks/use-result-aspect-ratio", () => ({
  useResultAspectRatio: () => ({ aspectRatio: undefined, onLoadDimensions: vi.fn() }),
}))

// Spread the REAL @nodaro/shared so any symbol the (non-mocked) component
// import graph needs at module-eval time is present — e.g. target-handle-
// registry's ANALYZABLE_PICKER_TYPES, loaded transitively via the real
// handle-with-popover above. Only buildVideoCreditModelIdentifier is
// overridden (the one symbol this test pins). The heavy catalog chain the
// node doesn't care about is short-circuited at @/lib/handle-limits below.
vi.mock("@nodaro/shared/credits", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@nodaro/shared/credits")>()),
  buildVideoCreditModelIdentifier: vi.fn(() => "kling"),
}))

// Short-circuit the handle-limits import chain — it transitively pulls
// @nodaro/shared catalog (REF_IMAGE_MAX_LIMITS, getModel, ...) and
// config-panels/model-options (creditRangesAll), none of which the
// generate-video-node test cares about. The component only reads
// `getHandleConnectionLimit(...)?.limit` to build the disabled-handles set;
// returning null skips all the disabled styling.
vi.mock("@/lib/handle-limits", () => ({
  getHandleConnectionLimit: () => null,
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

// ---------------------------------------------------------------------------
// Component import (after all mocks)
// ---------------------------------------------------------------------------

import { GenerateVideoNode } from "../generate-video-node"
import { videoGenerationCreditId } from "@nodaro/shared/credits"
import { VIDEO_DURATION_AUTO } from "@nodaro/shared/model-catalog"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const generateVideoData = dataFactory<GenerateVideoNodeData>({
  label: "Generate Video",
  provider: "kling",
  // required by GenerateVideoNodeData (inherited from ImageToVideoData), absent from this test's defaults: the node's defaultData values
  duration: 4,
  fieldMappings: {},
})

/** Renders the node with `overrides` merged over the defaults. */
function renderNode(overrides: Partial<GenerateVideoNodeData> = {}) {
  return render(<GenerateVideoNode {...nodeProps({ id: "gv-1", type: "generate-video", data: generateVideoData(overrides) })} />)
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("GenerateVideoNode", () => {
  describe("smoke + basics", () => {
    it("renders without crashing in idle state", () => {
      const { container } = renderNode()
      expect(container.firstChild).toBeTruthy()
      expect(screen.getByTestId("base-node")).toBeInTheDocument()
    })

    it("passes i2v category to BaseNode", () => {
      renderNode()
      expect(screen.getByTestId("base-node")).toHaveAttribute("data-category", "i2v")
    })

    it("uses nodeData.label", () => {
      renderNode({ label: "My Custom Video" })
      expect(screen.getByTestId("editable-label")).toHaveTextContent("My Custom Video")
    })

    it("renders the quick toolbar", () => {
      renderNode()
      expect(screen.getByTestId("quick-toolbar")).toBeInTheDocument()
    })
  })

  describe("visual states", () => {
    it("shows spinner when running", () => {
      renderNode({ executionStatus: "running" })
      expect(screen.getByTestId("base-node")).toHaveAttribute("data-is-running", "true")
      const baseNode = screen.getByTestId("base-node")
      expect(baseNode.querySelector(".animate-spin")).toBeInTheDocument()
    })

    it("shows error state when failed", () => {
      renderNode({ executionStatus: "failed", errorMessage: "Provider timeout" })
      expect(screen.getByText("Failed")).toBeInTheDocument()
      expect(screen.getByText("Provider timeout")).toBeInTheDocument()
    })

    it("shows video element when result exists", () => {
      renderNode({
        generatedVideoUrl: "https://cdn.example.com/video.mp4",
        generatedResults: [{ url: "https://cdn.example.com/video.mp4", jobId: "j1", timestamp: "2026-08-03T00:00:00.000Z" }],
      })
      const video = document.querySelector("video")
      expect(video).toBeInTheDocument()
      expect(video!.getAttribute("src")).toBe("https://cdn.example.com/video.mp4")
    })
  })

  describe("handles — 12 inputs + 1 output", () => {
    it("has 11 input typed pips on the left + 1 output pip on the right (no Audio: a Merge Video & Audio node lays a soundtrack)", () => {
      renderNode()
      // 11 input pips
      const inputIds = [
        "prompt", "negative",
        "startFrame", "endFrame", "imageReferences", "videoReferences",
        "audioReferences",
        "assets", "elements", "look",
        "settings",
      ]
      for (const id of inputIds) {
        const pip = screen.getByTestId(`pip-${id}`)
        expect(pip).toHaveAttribute("data-type", "target")
        expect(pip).toHaveAttribute("data-position", "left")
      }
      expect(screen.queryByTestId("pip-audio")).toBeNull()
      // 1 output pip
      const videoPip = screen.getByTestId("pip-video")
      expect(videoPip).toHaveAttribute("data-type", "source")
      expect(videoPip).toHaveAttribute("data-position", "right")
    })

    it("has 11 target handle configs + 1 source on BaseNode (external true)", () => {
      renderNode()
      const inputIds = [
        "prompt", "negative",
        "startFrame", "endFrame", "imageReferences", "videoReferences",
        "audioReferences",
        "assets", "elements", "look",
        "settings",
      ]
      for (const id of inputIds) {
        const h = screen.getByTestId(`handle-config-${id}`)
        expect(h).toHaveAttribute("data-type", "target")
        expect(h).toHaveAttribute("data-position", "left")
        expect(h).toHaveAttribute("data-external", "true")
      }
      const out = screen.getByTestId("handle-config-video")
      expect(out).toHaveAttribute("data-type", "source")
      expect(out).toHaveAttribute("data-position", "right")
    })

    it("grouped vertical spacing — text cluster at 24/52, image at 92/120/148/176, audio refs at 216, pickers at 284/312/340, settings at 380", () => {
      renderNode()
      // Text cluster (28 between)
      expect(screen.getByTestId("pip-prompt")).toHaveAttribute("data-top", "calc(100% - 24px)")
      expect(screen.getByTestId("pip-negative")).toHaveAttribute("data-top", "calc(100% - 52px)")
      // Image cluster (40 gap → 92, then 28 between)
      expect(screen.getByTestId("pip-startFrame")).toHaveAttribute("data-top", "calc(100% - 92px)")
      expect(screen.getByTestId("pip-endFrame")).toHaveAttribute("data-top", "calc(100% - 120px)")
      expect(screen.getByTestId("pip-imageReferences")).toHaveAttribute("data-top", "calc(100% - 148px)")
      expect(screen.getByTestId("pip-videoReferences")).toHaveAttribute("data-top", "calc(100% - 176px)")
      // Audio cluster (40 gap → 216)
      expect(screen.getByTestId("pip-audioReferences")).toHaveAttribute("data-top", "calc(100% - 216px)")
      // Pickers cluster (40 gap → 284); look on top, elements in middle
      expect(screen.getByTestId("pip-assets")).toHaveAttribute("data-top", "calc(100% - 284px)")
      expect(screen.getByTestId("pip-elements")).toHaveAttribute("data-top", "calc(100% - 312px)")
      expect(screen.getByTestId("pip-look")).toHaveAttribute("data-top", "calc(100% - 340px)")
      // Settings: its own cluster (40 gap → 380)
      expect(screen.getByTestId("pip-settings")).toHaveAttribute("data-top", "calc(100% - 380px)")
      // Output handle pinned to 24px from top — symmetric with bottom-most input
      expect(screen.getByTestId("pip-video")).toHaveAttribute("data-top", "24px")
    })

    it("orderMatters set on references-like handles (imageReferences, videoReferences, audioReferences, assets)", () => {
      renderNode()
      expect(screen.getByTestId("pip-imageReferences")).toHaveAttribute("data-order-matters", "true")
      expect(screen.getByTestId("pip-videoReferences")).toHaveAttribute("data-order-matters", "true")
      expect(screen.getByTestId("pip-audioReferences")).toHaveAttribute("data-order-matters", "true")
      expect(screen.getByTestId("pip-assets")).toHaveAttribute("data-order-matters", "true")
    })
  })
})

/** The price id the node's cost pill asks for, on a canvas holding these nodes and wires beside it. */
function pillIdOn(data: Partial<GenerateVideoNodeData>, sources: WorkflowNode[], edges: WorkflowEdge[]): unknown {
  graph.nodes = [...sources, workflowNode("gv-1", "generate-video", { label: "Generate Video", ...data })]
  graph.edges = edges
  graph.creditIds.length = 0
  try {
    renderNode(data)
    return graph.creditIds.at(-1)
  } finally {
    graph.nodes = []
    graph.edges = []
  }
}

describe("GenerateVideoNode — the cost pill's price id", () => {
  // Seedance 2.5's "Use the reference video as": the pill names the row of the
  // length the run is priced at (the same helper as the run-level estimate).
  const CLIP = "https://cdn.example/clip.mp4"
  const STORED: Partial<GenerateVideoNodeData> = { provider: "seedance-2-5", resolution: "720p", aspectRatio: "16:9", duration: 5 }
  const idAt = (duration: number) =>
    videoGenerationCreditId({ provider: "seedance-2-5", duration, nodeType: "image-to-video", resolution: "720p", hasVideoRef: true })
  function pillIdFor(data: Partial<GenerateVideoNodeData>, clipSec: number): unknown {
    const clip = workflowNode("clip", "upload-video", { label: "clip", url: CLIP, generatedResults: [{ url: CLIP, duration: clipSec }] })
    return pillIdOn(data, [clip], [workflowEdge("clip", "gv-1", { id: "e1", sourceHandle: "video", targetHandle: "videoReferences" })])
  }

  it("Seedance v1 with no resolution: a start frame names the row of the run from a picture once its upload has one", () => {
    const pillIdWith = (url: string) =>
      pillIdOn({ provider: "bytedance-pro", duration: 5 }, [workflowNode("still", "upload-image", { label: "still", url })], [workflowEdge("still", "gv-1", { id: "e1", sourceHandle: "image", targetHandle: "startFrame" })])
    expect(pillIdWith("")).toBe("bytedance-pro:5s:720p")
    expect(pillIdWith("https://cdn.example/still.png")).toBe("bytedance-pro:5s:480p")
  })

  it("Edit with a 6 s clip names the automatic-length row", () => {
    expect(pillIdFor({ ...STORED, referenceTaskType: "edit" }, 6)).toBe(idAt(VIDEO_DURATION_AUTO))
  })

  it("Extend at an automatic length names the model's default-length row", () => {
    expect(pillIdFor({ ...STORED, duration: VIDEO_DURATION_AUTO, referenceTaskType: "extend" }, 6)).toBe(idAt(8))
  })

  it("a node without the setting, or Edit with a 3 s clip, names the stored length's row", () => {
    expect(pillIdFor(STORED, 6)).toBe(idAt(5))
    expect(pillIdFor({ ...STORED, referenceTaskType: "edit" }, 3)).toBe(idAt(5))
  })

  // This node's own Run makes no image first: a start frame wired but still empty is no frame, and the run goes from text at 768P.
  it("Hailuo 02 Standard at 512P names its own row only with a picture on its start frame", () => {
    const hailuo: Partial<GenerateVideoNodeData> = { provider: "hailuo-standard", resolution: "512P", duration: 6 }
    const idFrom = (nodeType: "image-to-video" | "text-to-video") => videoGenerationCreditId({ ...hailuo, provider: "hailuo-standard", nodeType })
    const pillWithPhoto = (url: string): unknown =>
      pillIdOn(hailuo, [workflowNode("u", "upload-image", { label: "Photo", url })], [workflowEdge("u", "gv-1", { id: "e1", sourceHandle: "image", targetHandle: "startFrame" })])
    expect(idFrom("image-to-video")).not.toBe(idFrom("text-to-video"))
    expect(pillWithPhoto("https://cdn.example/a.png")).toBe(idFrom("image-to-video"))
    expect(pillWithPhoto("")).toBe(idFrom("text-to-video"))
  })
})

describe("GenerateVideoNode — a Kling 3.0 multi-shot clip's price id", () => {
  it("names the row of the shots' total, with sound; with multi-shot off, the node's own length and sound", () => {
    const kling: Partial<GenerateVideoNodeData> = { provider: "kling-3.0", duration: 4, sound: false, mode: "std", shots: [{ prompt: "a", duration: 5 }, { prompt: "b", duration: 6 }] }
    expect(pillIdOn({ ...kling, multiShot: true }, [], [])).toBe("kling-3.0:11s:720p:audio")
    expect(pillIdOn({ ...kling, multiShot: false }, [], [])).toBe("kling-3.0:4s:720p")
  })
})

describe("GenerateVideoNode — Grok Imagine's price id follows the pictures it gets", () => {
  // A run that names no size renders 720p from text and 480p from an image, and the two are priced apart.
  function pillIdWith(targetHandle: string | undefined, data: Partial<GenerateVideoNodeData> = {}, file = "https://cdn.example/still.png"): unknown {
    const stored: Partial<GenerateVideoNodeData> = { provider: "grok-i2v", duration: 6, ...data }
    const still = workflowNode("still", "upload-image", { label: "still", url: file })
    return pillIdOn(stored, [still], targetHandle ? [workflowEdge("still", "gv-1", { id: "e1", sourceHandle: "image", targetHandle })] : [])
  }

  it("names 720p from text, and 480p with a frame or a reference image", () => {
    expect(pillIdWith(undefined)).toBe("grok-i2v:6s:720p")
    for (const handle of ["startFrame", "endFrame", "imageReferences"]) {
      expect(pillIdWith(handle), handle).toBe("grok-i2v:6s:480p")
      // Wired, but with no picture in it: made from text.
      expect(pillIdWith(handle, {}, ""), handle).toBe("grok-i2v:6s:720p")
    }
  })

  it("names 720p while the upload wired in has no file: the run goes from text", () => {
    expect(pillIdWith("startFrame", {}, "")).toBe("grok-i2v:6s:720p")
  })

  it("names the size the node sets, whatever is wired", () => {
    expect(pillIdWith(undefined, { resolution: "480p" })).toBe("grok-i2v:6s:480p")
    expect(pillIdWith("startFrame", { resolution: "720p", duration: 10 })).toBe("grok-i2v:10s:720p")
  })
})
