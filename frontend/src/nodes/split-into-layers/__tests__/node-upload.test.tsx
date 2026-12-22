// A picture uploaded on the Split into Layers node: its progress shows on the
// node while it goes up, a failure stays there with Retry, and Retry finishes
// the same upload (the node gets the picture). The real hook, tracker and
// status run; only the network call is mocked.
import { describe, it, expect, vi, afterEach } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ComponentProps } from "react"
import type * as BaseNodeModule from "@/components/nodes/base-node"
import type { UnitNodeKit } from "@/nodes/kit"
import type { UploadOptions, UploadResult } from "@/lib/api"
import type { SplitIntoLayersData } from "../types"
import { nodeProps } from "@/test-utils/typed-mocks"

const kit = vi.hoisted((): UnitNodeKit => ({
  isSettingsOpen: false,
  videoAutoplay: false,
  updateNodeData: vi.fn<UnitNodeKit["updateNodeData"]>(),
  run: vi.fn<UnitNodeKit["run"]>(),
  toggleSettings: vi.fn<UnitNodeKit["toggleSettings"]>(),
  openFreeCut: vi.fn<UnitNodeKit["openFreeCut"]>(),
}))
const uploadFile = vi.hoisted(() => vi.fn<(file: File, userId?: string, options?: UploadOptions) => Promise<UploadResult>>())

vi.mock("@/lib/api", async (io) => ({ ...(await io<object>()), uploadFile }))
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "user-1" } }) }))
vi.mock("@xyflow/react", () => ({ Position: { Top: "top", Bottom: "bottom", Left: "left", Right: "right" } }))
vi.mock("@/components/nodes/base-node", () => ({ BaseNode: ({ children }: ComponentProps<typeof BaseNodeModule.BaseNode>) => <div data-testid="base-node">{children}</div> }))
vi.mock("@/components/nodes/handle-with-popover", () => ({ HANDLE_COLORS: { image: "image", look: "look" }, HandleWithPopover: () => null }))
vi.mock("@/components/nodes/run-node-button", () => ({ RunNodeButton: () => null }))
vi.mock("@/components/nodes/editable-node-label", () => ({ EditableNodeLabel: () => null }))
vi.mock("@/components/nodes/node-job-progress", () => ({ NodeJobProgress: () => null }))
vi.mock("@/components/nodes/use-unit-node-kit", () => ({ useUnitNodeKit: () => kit }))
vi.mock("@/components/nodes/use-unit-upstream-output", () => ({ useUnitUpstreamOutput: () => undefined }))
vi.mock("@/components/editor/media-preview-modal", () => ({ MediaPreviewModal: () => null }))
vi.mock("@/components/ui/cached-image", () => ({ CachedImage: () => null }))
vi.mock("@/components/ui/delete-confirmation-dialog", () => ({ DeleteConfirmationDialog: () => null }))
vi.mock("@/hooks/use-result-aspect-ratio", () => ({ useResultAspectRatio: () => ({ aspectRatio: undefined, onLoadDimensions: vi.fn() }) }))
vi.mock("@/hooks/use-upstream-image-aspect", () => ({ useUpstreamImageAspect: () => undefined }))
vi.mock("@/hooks/use-model-credit-cost", () => ({ useModelCredits: () => 94 }))

import { NodeComponent as SplitIntoLayersNode } from "../node"
import { definition } from "../definition.generated"
import { useUploadTracker } from "@/lib/upload-tracker"
import { UploadNotSentError } from "@/lib/upload-limits"

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  useUploadTracker.setState({ uploads: {}, views: {} })
})

const STORED: UploadResult = {
  url: "https://r2.test/picture.png",
  thumbnailUrl: null,
  assetId: "asset-1",
  category: "image",
  filename: "picture.png",
  sizeBytes: 100,
  mimeType: "image/png",
  metadata: {},
  r2Key: "uploads/picture.png",
}

describe("Split into Layers: uploading a picture on the node", () => {
  it("shows the progress, keeps a failure with Retry, and Retry gives the node the picture", async () => {
    let failFirst: (err: unknown) => void = () => {}
    uploadFile.mockImplementationOnce((_file, _user, options) => {
      options?.onProgress?.(40, 100)
      return new Promise<UploadResult>((_resolve, reject) => { failFirst = reject })
    })
    uploadFile.mockResolvedValueOnce(STORED)

    const data: SplitIntoLayersData = { ...definition.defaultData }
    const { container } = render(<SplitIntoLayersNode {...nodeProps({ id: "split", type: definition.type, data })} />)
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')
    expect(input).not.toBeNull()
    const file = new File([new Uint8Array(100)], "picture.png", { type: "image/png" })
    fireEvent.change(input!, { target: { files: [file] } })

    // Pending: a real progress bar with its percent, on the node.
    const bar = await screen.findByRole("progressbar")
    expect(bar).toHaveAttribute("value", "40")
    expect(screen.getByTestId("upload-progress")).toBeInTheDocument()

    // A failure that trying again can change stays on the node, with Retry.
    await act(async () => { failFirst(new UploadNotSentError("picture.png")) })
    expect(await screen.findByRole("alert")).toBeInTheDocument()
    expect(screen.queryByRole("progressbar")).toBeNull()
    expect(kit.updateNodeData).not.toHaveBeenCalled()

    // Retry sends the same file again, and the original upload finishes: the node gets the picture.
    fireEvent.click(screen.getByRole("button", { name: /retry/i }))
    await waitFor(() => expect(kit.updateNodeData).toHaveBeenCalledWith({ imageUrl: STORED.url }))
    expect(uploadFile).toHaveBeenCalledTimes(2)
    expect(uploadFile.mock.calls[1]?.[0]).toBe(file)
    expect(screen.queryByRole("alert")).toBeNull()
  })
})
