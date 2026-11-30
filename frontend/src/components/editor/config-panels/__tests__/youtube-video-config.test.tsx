// The Video URL node's settings panel. It used to carry its own copy of the
// platform regexes and the download flow (and knew nothing of the audio track
// the card fetched); it now writes through the same controller as the card and
// renders the same download block.
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import type { ComponentProps } from "react"
import type * as VideoLinkIngest from "@/lib/video-link-ingest"
import type * as VideoLinkStatusModule from "@/components/nodes/video-link-status"
import type * as Api from "@/lib/api"
import type * as CachedImageUi from "@/components/ui/cached-image"
import type * as NodeInputResolver from "@/components/editor/workflow-editor/node-input-resolver"
import type * as PromptSnippetsQueries from "@/hooks/queries/use-prompt-snippets-queries"
import type { YouTubeVideoData } from "@/types/nodes"
import type { OnUpdate } from "@/test-utils/typed-mocks"

const { configProps, dataFactory, workflowStore } = await vi.hoisted(() => import("@/test-utils/typed-mocks"))

type VideoLinkStatusProps = ComponentProps<typeof VideoLinkStatusModule.VideoLinkStatus>

const setVideoLinkUrl = vi.fn<typeof VideoLinkIngest.setVideoLinkUrl>()
vi.mock("@/lib/video-link-ingest", () => ({
  setVideoLinkUrl: (...a: Parameters<typeof VideoLinkIngest.setVideoLinkUrl>) => setVideoLinkUrl(...a),
}))

const statusProps = vi.fn<(props: VideoLinkStatusProps) => void>()
vi.mock("@/components/nodes/video-link-status", () => ({
  VideoLinkStatus: (props: VideoLinkStatusProps) => {
    statusProps(props)
    return <div data-testid="video-link-status" />
  },
}))

vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: workflowStore({ edges: [], nodes: [] }),
}))
vi.mock("@/lib/api", () => ({ uploadAudio: vi.fn<typeof Api.uploadAudio>(), fetchYouTubeOEmbed: vi.fn<typeof Api.fetchYouTubeOEmbed>() }))
vi.mock("@/ee/components/credits/StorageExceededModal", () => ({ StorageExceededModal: () => null }))
vi.mock("@/components/ui/cached-image", () => ({
  CachedImage: (props: ComponentProps<typeof CachedImageUi.CachedImage>) => <img data-testid="thumb" src={props.src} alt={props.alt} />,
}))
vi.mock("@/components/editor/workflow-editor/node-input-resolver", () => ({
  resolveEdgeValuesForTableColumn: (() => null) satisfies typeof NodeInputResolver.resolveEdgeValuesForTableColumn,
}))
vi.mock("@/hooks/queries/use-prompt-snippets-queries", () => ({
  useSnippetPool: (() => []) satisfies typeof PromptSnippetsQueries.useSnippetPool,
}))

import { YouTubeVideoConfig } from "../input-configs"
import { translate } from "@/lib/i18n"

const YT = "https://www.youtube.com/watch?v=aqz-KE-bpKQ"

const videoUrlData = dataFactory<YouTubeVideoData>({ label: "Video URL", youtubeUrl: "", videoId: "", title: "", thumbnailUrl: "" })

function renderPanel(data: Partial<YouTubeVideoData>, nodeId: string | null = "n1") {
  const onUpdate = vi.fn<OnUpdate>()
  render(<YouTubeVideoConfig {...configProps(videoUrlData(data), { onUpdate })} nodeId={nodeId} />)
  return { onUpdate }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe("YouTubeVideoConfig", () => {
  it("writes the link through the controller — never straight into node data", () => {
    const { onUpdate } = renderPanel({})
    fireEvent.change(screen.getByLabelText(translate("en", "inputcfg.videoUrl")), { target: { value: YT } })
    expect(setVideoLinkUrl).toHaveBeenCalledWith("n1", YT)
    // A direct write would skip the reset of the previous link's file and the
    // download itself — exactly how the panel and the card drifted apart.
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it("renders the shared download block for this node", () => {
    renderPanel({ youtubeUrl: YT, videoId: "aqz-KE-bpKQ" })
    expect(screen.getByTestId("video-link-status")).toBeInTheDocument()
    expect(statusProps).toHaveBeenCalledWith(expect.objectContaining({ nodeId: "n1", variant: "panel" }))
  })

  it("shows the downloaded file's thumbnail over the link's own, and the title", () => {
    renderPanel({
      youtubeUrl: YT,
      videoId: "aqz-KE-bpKQ",
      title: "Big Buck Bunny",
      thumbnailUrl: "https://img.youtube.com/vi/aqz-KE-bpKQ/hqdefault.jpg",
      downloadedThumbnailUrl: "https://cdn.nodaro.ai/thumbnails/yt-1.jpg",
    })
    expect(screen.getByTestId("thumb")).toHaveAttribute("src", "https://cdn.nodaro.ai/thumbnails/yt-1.jpg")
    expect(screen.getByText("Big Buck Bunny")).toBeInTheDocument()
  })

  it("stays inert without a node id rather than writing to nowhere", () => {
    renderPanel({}, null)
    fireEvent.change(screen.getByLabelText(translate("en", "inputcfg.videoUrl")), { target: { value: YT } })
    expect(setVideoLinkUrl).not.toHaveBeenCalled()
    expect(screen.queryByTestId("video-link-status")).toBeNull()
  })
})
