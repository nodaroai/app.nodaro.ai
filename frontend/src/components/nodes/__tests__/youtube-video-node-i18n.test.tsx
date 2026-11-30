// The YouTube/social node card was one of the last raw-English node surfaces:
// its URL placeholder, download button, "Not downloaded" / "Audio ready"
// badges and the ✕ tooltip were all hardcoded. These lock them to the dict and
// to a LIVE language switch (the node is memo()-wrapped, so a t() call that
// isn't a hook subscription would freeze on the boot locale).
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, cleanup, act } from "@testing-library/react"
import type { ComponentProps, ReactNode } from "react"
import type * as XyFlow from "@xyflow/react"
import type * as PopoverUi from "@/components/ui/popover"
import type * as BaseNodeModule from "../base-node"
import type * as CachedImageModule from "@/components/ui/cached-image"
import type { YouTubeVideoData } from "@/types/nodes"
import { dataFactory, nodeProps } from "@/test-utils/typed-mocks"

const { workflowStore } = await vi.hoisted(() => import("@/test-utils/typed-mocks"))

vi.mock("@xyflow/react", () => ({
  Position: { Top: "top", Bottom: "bottom", Left: "left", Right: "right" },
  Handle: ({ type, id }: ComponentProps<typeof XyFlow.Handle>) => <div data-testid={`handle-${type}-${id}`} />,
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

vi.mock("@/hooks/use-handle-connections", () => ({ useHandleConnections: () => [] }))

vi.mock("../base-node", () => ({
  BaseNode: ({ children }: ComponentProps<typeof BaseNodeModule.BaseNode>) => <div data-testid="base-node">{children}</div>,
}))

vi.mock("lucide-react", () => new Proxy({}, {
  get: (_t, prop) => (typeof prop === "string" && prop !== "then" ? () => null : undefined),
  has: () => true,
}))

vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: workflowStore({ updateNodeData: () => {} }),
}))

vi.mock("@/components/ui/cached-image", () => ({
  CachedImage: ({ src, alt }: ComponentProps<typeof CachedImageModule.CachedImage>) => (
    <img data-testid="cached-image" src={src} alt={alt} />
  ),
}))

vi.mock("@/lib/api", () => ({
  fetchYouTubeOEmbed: vi.fn(),
  startVideoDownload: vi.fn(),
  downloadYouTubeAudio: vi.fn(),
}))

// The content rights declaration the box shows (the real controller reads it through the app's client).
vi.mock("@/lib/content-rights", () => ({
  useRightsDeclaration: () => ({ status: "ready", declaration: { version: 1, text: "I hold the rights to this content." } }),
  reloadDeclaration: vi.fn(),
  confirmLink: vi.fn(),
  DeclarationChangedError: class DeclarationChangedError extends Error {},
}))

vi.mock("react-dom", async () => {
  const actual = await vi.importActual("react-dom")
  return { ...actual, createPortal: (node: ReactNode) => node }
})

import { YouTubeVideoNode } from "../youtube-video-node"
import { useLocaleStore } from "@/lib/locale-store"
import { translate } from "@/lib/i18n"

const youtubeData = dataFactory<YouTubeVideoData>({
  label: "YouTube Video",
  youtubeUrl: "",
  videoId: "",
  // required by YouTubeVideoData, absent from this test's defaults: "" as in the
  // youtube-video node's defaultData (the card reads both by truthiness).
  title: "",
  thumbnailUrl: "",
})

function renderNode(data: Partial<YouTubeVideoData> = {}) {
  return render(<YouTubeVideoNode {...nodeProps({ id: "node-1", type: "youtube-video", data: youtubeData(data), selected: false })} />)
}

/** A non-YouTube (TikTok) link that has resolved but not been downloaded yet —
 *  the state that renders "Not downloaded" + the Download button + ✕. */
const NEEDS_DOWNLOAD: Partial<YouTubeVideoData> = {
  youtubeUrl: "https://www.tiktok.com/@someone/video/123",
  videoId: "123",
  title: "clip",
}

describe("YouTubeVideoNode copy comes from the dict", () => {
  afterEach(() => {
    cleanup()
    act(() => useLocaleStore.getState().setLocale("en"))
  })

  it("takes the URL placeholder from the dict and follows a language switch", () => {
    renderNode()
    expect(
      screen.getByPlaceholderText(translate("en", "inputcfg.youtubeFacebookTiktokInstagramOrX")),
    ).toBeInTheDocument()

    act(() => useLocaleStore.getState().setLocale("he"))
    expect(
      screen.getByPlaceholderText(translate("he", "inputcfg.youtubeFacebookTiktokInstagramOrX")),
    ).toBeInTheDocument()
    expect(
      screen.queryByPlaceholderText(translate("en", "inputcfg.youtubeFacebookTiktokInstagramOrX")),
    ).not.toBeInTheDocument()
  })

  it("localizes the not-downloaded state (the content rights box, its badge, button, ✕ tooltip)", () => {
    renderNode(NEEDS_DOWNLOAD)
    // Unticked, the badge asks for the box; the box's own line is from the dict too.
    expect(screen.getByText(translate("en", "videolink.rightsNeeded"))).toBeInTheDocument()
    expect(screen.getByText(translate("en", "videolink.rightsConfirm"))).toBeInTheDocument()
    expect(screen.getByText(translate("en", "inputcfg.downloadVideo"))).toBeInTheDocument()
    expect(screen.getByTitle(translate("en", "imgcfg.remove"))).toBeInTheDocument()

    act(() => useLocaleStore.getState().setLocale("he"))
    expect(screen.getByText(translate("he", "videolink.rightsNeeded"))).toBeInTheDocument()
    expect(screen.getByText(translate("he", "videolink.rightsConfirm"))).toBeInTheDocument()
    expect(screen.getByText(translate("he", "inputcfg.downloadVideo"))).toBeInTheDocument()
    expect(screen.getByTitle(translate("he", "imgcfg.remove"))).toBeInTheDocument()
    expect(screen.queryByTitle(translate("en", "imgcfg.remove"))).not.toBeInTheDocument()
  })

  it("localizes the audio-download status line", () => {
    renderNode({ ...NEEDS_DOWNLOAD, audioDownloadStatus: "completed" })
    expect(screen.getByText(translate("en", "inputcfg.audioReady"))).toBeInTheDocument()

    act(() => useLocaleStore.getState().setLocale("he"))
    expect(screen.getByText(translate("he", "inputcfg.audioReady"))).toBeInTheDocument()
    expect(screen.queryByText(translate("en", "inputcfg.audioReady"))).not.toBeInTheDocument()
  })
})
