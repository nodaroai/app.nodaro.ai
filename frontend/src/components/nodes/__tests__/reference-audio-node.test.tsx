import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import type { ComponentProps } from "react"
import type * as XyFlow from "@xyflow/react"
import type * as PopoverUi from "@/components/ui/popover"
import type * as BaseNodeModule from "../base-node"
import type * as CachedImageModule from "@/components/ui/cached-image"
import type { ReferenceAudioData } from "@/types/nodes"
import { nodeProps } from "@/test-utils/typed-mocks"
import { ReferenceAudioNode } from "../reference-audio-node"
import { trackUpload, useUploadTracker } from "@/lib/upload-tracker"
import { referenceAudioUploadId } from "@/lib/reference-audio-upload"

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

vi.mock("lucide-react", () => {
  const I = (p: Record<string, unknown>) => <span data-testid="mock-icon" {...p} />
  return { Music: I, Volume2: I, Loader2: I, AlertCircle: I, CheckCircle2: I, RotateCcw: I, X: I }
})

vi.mock("@/components/ui/cached-image", () => ({
  CachedImage: (props: ComponentProps<typeof CachedImageModule.CachedImage>) => <img data-testid="cached-image" src={props.src} alt={props.alt} />,
}))

/** Renders the node with `data` in place of the default (not merged over it). The default is
 *  a bare YouTube source: no link, thumbnail or audio, so the data is partial. */
function renderNode({ data = { label: "Ref Audio", sourceType: "youtube" } }: { data?: Partial<ReferenceAudioData> } = {}) {
  return render(<ReferenceAudioNode {...nodeProps({ id: "node-1", type: "reference-audio", data })} />)
}

describe("ReferenceAudioNode", () => {
  it("renders without crashing", () => {
    renderNode()
    expect(screen.getByTestId("base-node")).toBeInTheDocument()
  })

  it("passes label as 'Ref Audio'", () => {
    renderNode()
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-label", "Ref Audio")
  })

  it("passes correct category", () => {
    renderNode()
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-category", "input")
  })

  it("passes correct credits", () => {
    renderNode()
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-credits", "0")
  })

  it("shows placeholder when no thumbnail", () => {
    renderNode()
    const dashed = document.querySelector(".border-dashed")
    expect(dashed).toBeInTheDocument()
  })

  it("shows source type badge", () => {
    renderNode()
    expect(screen.getByText("YT")).toBeInTheDocument()
  })

  it("shows a file upload started in its panel on the card: progress with Cancel", async () => {
    useUploadTracker.setState({ uploads: {}, views: {} })
    const file = new File([new Uint8Array(4)], "voice.mp3", { type: "audio/mpeg" })
    const pending = trackUpload(referenceAudioUploadId("node-1"), file, (signal, onProgress) => {
      onProgress(2, 4)
      return new Promise<never>((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason)))
    }, { reasonOf: () => "", isFinal: () => true, isResumable: () => false })
    renderNode({ data: { label: "Ref Audio", sourceType: "upload" } })
    expect(await screen.findByRole("progressbar")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /cancel the upload of voice\.mp3/i })).toBeInTheDocument()
    const tracked = useUploadTracker.getState().uploads[referenceAudioUploadId("node-1")]
    if (tracked?.phase === "uploading") tracked.cancel()
    await pending.catch(() => {})
  })
})
