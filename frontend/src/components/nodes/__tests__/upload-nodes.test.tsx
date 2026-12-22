import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import type { ComponentProps } from "react"
import type * as XyFlow from "@xyflow/react"
import type { NodeProps } from "@xyflow/react"
import type * as PopoverUi from "@/components/ui/popover"
import type * as BaseNodeModule from "../base-node"
import type * as CachedImageModule from "@/components/ui/cached-image"
import type * as AudioResultOverlayModule from "../audio-result-overlay"
import { nodeProps } from "@/test-utils/typed-mocks"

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
  BaseNode: ({ children, label, category, credits, id, handles }: ComponentProps<typeof BaseNodeModule.BaseNode>) => (
    <div
      data-testid="base-node"
      data-label={label}
      data-category={category}
      data-credits={credits}
      data-id={id}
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

function MockIcon(props: Record<string, unknown>) {
  return <span data-testid="mock-icon" {...props} />
}

vi.mock("lucide-react", () => ({
  ImageIcon: MockIcon,
  Maximize2: MockIcon,
  Upload: MockIcon,
  Link: MockIcon,
  Loader2: MockIcon,
  AlertCircle: MockIcon,
  X: MockIcon,
  Video: MockIcon,
  Film: MockIcon,
  Play: MockIcon,
  Music: MockIcon,
  Volume2: MockIcon,
  Download: MockIcon,
  Expand: MockIcon,
  Scissors: MockIcon,
  Pencil: MockIcon,
  Plus: MockIcon,
  LayoutGrid: MockIcon,
  ExternalLink: MockIcon,
}))

vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: workflowStore({
    updateNodeData: () => {},
    videoAutoplay: false,
    openFreeCut: () => {},
    openImageEdit: () => {},
    edges: [],
    nodes: [],
  }),
}))

vi.mock("@/hooks/use-upstream-url", () => ({
  useUpstreamUrl: () => {},
}))

vi.mock("@/hooks/use-file-upload", () => ({
  useFileUpload: () => ({
    upload: vi.fn(),
    uploadId: "upload-1",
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

vi.mock("@/components/ui/cached-image", () => ({
  CachedImage: ({ src, alt }: ComponentProps<typeof CachedImageModule.CachedImage>) => (
    <img data-testid="cached-image" src={src} alt={alt} />
  ),
}))

vi.mock("@/components/ui/image-lightbox", () => ({
  ImageLightbox: () => null,
}))

vi.mock("@/ee/components/credits/StorageExceededModal", () => ({
  StorageExceededModal: () => null,
}))

vi.mock("@/components/editor/media-preview-modal", () => ({
  MediaPreviewModal: () => null,
}))

vi.mock("@/components/ui/delete-confirmation-dialog", () => ({
  DeleteConfirmationDialog: () => null,
}))

vi.mock("@/components/editor/save-to-library-button", () => ({
  SaveToLibraryButton: () => null,
}))

vi.mock("@/lib/utils", () => ({
  cn: (...args: unknown[]) => args.filter(Boolean).join(" "),
  copyToClipboard: vi.fn(),
  computeDeleteResultUpdates: vi.fn().mockReturnValue({
    generatedResults: [],
    activeResultIndex: 0,
  }),
}))

vi.mock("../audio-result-overlay", () => ({
  AudioResultOverlay: ({ url }: ComponentProps<typeof AudioResultOverlayModule.AudioResultOverlay>) => (
    <div data-testid="audio-overlay">
      <audio src={url} controls>
        <track kind="captions" />
      </audio>
    </div>
  ),
}))

import { UploadImageNode } from "../upload-image-node"
import { UploadVideoNode } from "../upload-video-node"
import { UploadAudioNode } from "../upload-audio-node"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Each helper's `data` replaces the default whole. It stays loose: the cases
// render partial data (no assetId, url, filename, …) that the upload data types require.

function renderImageNode(overrides: Partial<NodeProps> = {}) {
  return render(<UploadImageNode {...nodeProps({ id: "node-1", type: "upload-image", data: { label: "Upload Image" }, selected: false, ...overrides })} />)
}

function renderVideoNode(overrides: Partial<NodeProps> = {}) {
  return render(<UploadVideoNode {...nodeProps({ id: "node-1", type: "upload-video", data: { label: "Upload Video" }, selected: false, ...overrides })} />)
}

function renderAudioNode(overrides: Partial<NodeProps> = {}) {
  return render(<UploadAudioNode {...nodeProps({ id: "node-1", type: "upload-audio", data: { label: "Upload Audio" }, selected: false, ...overrides })} />)
}

// ---------------------------------------------------------------------------
// UploadImageNode
// ---------------------------------------------------------------------------

describe("UploadImageNode", () => {
  it("renders without crashing", () => {
    renderImageNode()
    expect(screen.getByTestId("base-node")).toBeInTheDocument()
  })

  it("passes correct label to BaseNode", () => {
    renderImageNode({ data: { label: "Upload Image" } })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-label", "Upload Image")
  })

  it("has category input", () => {
    renderImageNode()
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-category", "input")
  })

  it("has credits 0", () => {
    renderImageNode()
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-credits", "0")
  })

  it("shows empty upload placeholder when no file is present", () => {
    renderImageNode()
    expect(screen.getByText("Choose Image")).toBeInTheDocument()
  })

  it("shows URL input field in empty state", () => {
    renderImageNode()
    // The modernized empty state shows the URL field inline with the upload
    // button (instead of a toggle). The placeholder is the affordance.
    expect(screen.getByPlaceholderText("or paste image URL...")).toBeInTheDocument()
  })

  it("shows the Pinterest discovery button in the empty state", () => {
    renderImageNode()
    expect(screen.getByText("or browse on Pinterest")).toBeInTheDocument()
  })

  it("has correct source handle", () => {
    renderImageNode()
    const handle = screen.getByTestId("handle-source-image")
    expect(handle).toHaveAttribute("data-type", "source")
    expect(handle).toHaveAttribute("data-position", "right")
  })

  it("renders image when a file is present", () => {
    renderImageNode({
      data: {
        label: "Upload Image",
        r2Url: "https://example.com/img.png",
        url: "https://example.com/img.png",
        filename: "photo.jpg",
        fileSize: 1024,
      },
    })
    expect(screen.getByAltText("photo.jpg")).toBeInTheDocument()
  })

  it("passes node id to BaseNode", () => {
    renderImageNode({ id: "img-42" })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-id", "img-42")
  })
})

// ---------------------------------------------------------------------------
// UploadVideoNode
// ---------------------------------------------------------------------------

describe("UploadVideoNode", () => {
  it("renders without crashing", () => {
    renderVideoNode()
    expect(screen.getByTestId("base-node")).toBeInTheDocument()
  })

  it("passes correct label to BaseNode", () => {
    renderVideoNode({ data: { label: "Upload Video" } })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-label", "Upload Video")
  })

  it("has category input", () => {
    renderVideoNode()
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-category", "input")
  })

  it("has credits 0", () => {
    renderVideoNode()
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-credits", "0")
  })

  it("shows empty upload placeholder when no file is present", () => {
    renderVideoNode()
    expect(screen.getByText("Choose Video")).toBeInTheDocument()
  })

  it("shows 'or use URL' toggle text", () => {
    renderVideoNode()
    expect(screen.getByText("or use URL")).toBeInTheDocument()
  })

  it("has correct source handle", () => {
    renderVideoNode()
    const handle = screen.getByTestId("handle-source-video")
    expect(handle).toHaveAttribute("data-type", "source")
    expect(handle).toHaveAttribute("data-position", "right")
  })

  it("renders video when a file is present", () => {
    const { container } = renderVideoNode({
      data: {
        label: "Upload Video",
        r2Url: "https://example.com/clip.mp4",
        url: "https://example.com/clip.mp4",
        filename: "clip.mp4",
        fileSize: 5242880,
      },
    })
    expect(container.querySelector("video")).toBeInTheDocument()
  })

  it("passes node id to BaseNode", () => {
    renderVideoNode({ id: "vid-7" })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-id", "vid-7")
  })
})

// ---------------------------------------------------------------------------
// UploadAudioNode
// ---------------------------------------------------------------------------

describe("UploadAudioNode", () => {
  it("renders without crashing", () => {
    renderAudioNode()
    expect(screen.getByTestId("base-node")).toBeInTheDocument()
  })

  it("passes correct label to BaseNode", () => {
    renderAudioNode({ data: { label: "Upload Audio" } })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-label", "Upload Audio")
  })

  it("has category input", () => {
    renderAudioNode()
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-category", "input")
  })

  it("has credits 0", () => {
    renderAudioNode()
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-credits", "0")
  })

  it("shows empty upload placeholder when no file is present", () => {
    renderAudioNode()
    expect(screen.getByText("Choose Audio")).toBeInTheDocument()
  })

  it("shows 'or use URL' toggle text", () => {
    renderAudioNode()
    expect(screen.getByText("or use URL")).toBeInTheDocument()
  })

  it("has correct source handle", () => {
    renderAudioNode()
    const handle = screen.getByTestId("handle-source-audio")
    expect(handle).toHaveAttribute("data-type", "source")
    expect(handle).toHaveAttribute("data-position", "right")
  })

  it("shows filename when a file is present", () => {
    renderAudioNode({
      data: {
        label: "Upload Audio",
        r2Url: "https://example.com/track.mp3",
        url: "https://example.com/track.mp3",
        filename: "track.mp3",
        fileSize: 3145728,
      },
    })
    expect(screen.getByText("track.mp3")).toBeInTheDocument()
  })

  it("passes node id to BaseNode", () => {
    renderAudioNode({ id: "aud-99" })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-id", "aud-99")
  })
})
