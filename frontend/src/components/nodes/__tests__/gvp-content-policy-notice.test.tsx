import { describe, it, expect, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import type { ComponentProps } from "react"
import type * as XyFlow from "@xyflow/react"
import type * as BaseNodeModule from "../base-node"
import type * as HandleWithPopoverModule from "../handle-with-popover"
import type * as EditableNodeLabelModule from "../editable-node-label"
import type * as NodeQuickStripModule from "../node-quick-strip"
import type * as NodeJobProgressModule from "../node-job-progress"
import type * as VideoResultOverlayModule from "../video-result-overlay"
import type { ContentPolicyRewriteEntry, GeneratedResult, GenerateVideoProNodeData } from "@/types/nodes"
import { dataFactory, nodeProps } from "@/test-utils/typed-mocks"

const { workflowStoreSplit } = await vi.hoisted(() => import("@/test-utils/typed-mocks-nodes"))

// ---------------------------------------------------------------------------
// Mocks — all declared before the component import. Harness mirrors
// generate-video-node.test.tsx (the closest sibling video-node test), adapted
// for generate-video-pro-node's own child set (NodeQuickStrip +
// GvpContinueControl instead of GenerateVideoQuickToolbar; VideoResultOverlay
// stubbed since that's what renders the populated video result here).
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
        <div key={h.id} data-testid={`handle-config-${h.id}`} data-type={h.type} data-position={h.position} />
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
    <div data-testid={`pip-${props.handleId}`} data-type={props.type} />
  ),
}))

// The real handle-with-popover (loaded via importOriginal above to keep
// HANDLE_COLORS/TEXT_HANDLE_COLOR real) statically imports MissingRefsChip,
// which transitively pulls config-panels/model-options (real @nodaro/shared
// registries this file deliberately mocks). Stub it — same rationale as
// generate-video-node.test.tsx.
vi.mock("../missing-refs-chip", () => ({ MissingRefsChip: () => null }))

vi.mock("../editable-node-label", () => ({
  EditableNodeLabel: ({ label }: ComponentProps<typeof EditableNodeLabelModule.EditableNodeLabel>) => <div data-testid="editable-label">{label}</div>,
}))

vi.mock("../node-quick-strip", () => ({
  NodeQuickStrip: ({ children }: ComponentProps<typeof NodeQuickStripModule.NodeQuickStrip>) => <div data-testid="quick-strip">{children}</div>,
}))

vi.mock("@/hooks/use-auth", () => ({ useCachedUserId: () => undefined, getCachedUserId: () => undefined }))

vi.mock("../gvp-continue-control", () => ({
  GvpContinueControl: () => null,
}))

vi.mock("../node-job-progress", () => ({
  NodeJobProgress: ({ progress }: ComponentProps<typeof NodeJobProgressModule.NodeJobProgress>) => (
    <div data-testid="node-job-progress" data-progress={String(progress ?? "")} />
  ),
}))

// Stubbed: only `url` matters for this test — the overlay's own controls
// (expand/download/copy/settings) aren't under test here.
vi.mock("../video-result-overlay", () => ({
  VideoResultOverlay: ({ url }: ComponentProps<typeof VideoResultOverlayModule.VideoResultOverlay>) => (
    <div data-testid="video-result-overlay" data-url={url} />
  ),
}))

vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: workflowStoreSplit(
    {
      updateNodeData: () => {},
      runSingleNode: () => {},
      selectNode: () => {},
      openFreeCut: () => {},
      nodes: [],
      edges: [],
      videoAutoplay: false,
      selectedNodeId: null,
    },
    { nodes: [], edges: [] },
  ),
}))

vi.mock("@/ee/hooks/use-model-credits", () => ({
  useVideoProCredits: () => ({ data: undefined, isError: false }),
  useModelCredits: () => 25,
}))

vi.mock("@/hooks/use-result-aspect-ratio", () => ({
  useResultAspectRatio: () => ({ aspectRatio: undefined, onLoadDimensions: vi.fn() }),
}))

// estimateGenerateVideoProCredits pulls the whole (heavy) workflow-editor
// types module transitively via @nodaro/shared credit-id builders + the ee
// credits cache — irrelevant to this test, stub the one symbol used.
vi.mock("@/components/editor/workflow-editor/types", () => ({
  estimateGenerateVideoProCredits: () => 100,
}))

vi.mock("@nodaro/shared/credits", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@nodaro/shared/credits")>()),
  buildVideoCreditModelIdentifier: vi.fn(() => "seedance-2"),
}))

vi.mock("@/components/editor/media-preview-modal", () => ({
  MediaPreviewModal: () => null,
}))

vi.mock("@/components/ui/delete-confirmation-dialog", () => ({
  DeleteConfirmationDialog: () => null,
}))

// ---------------------------------------------------------------------------
// Component import (after all mocks)
// ---------------------------------------------------------------------------

import { GenerateVideoProNode } from "../generate-video-pro-node"

const generateVideoProData = dataFactory<GenerateVideoProNodeData>({
  label: "Generate Video Pro",
  provider: "seedance-2",
  duration: 8,
})

/** Renders the node with `overrides` merged over the defaults. */
function renderNode(overrides: Partial<GenerateVideoProNodeData> = {}) {
  return render(
    <GenerateVideoProNode {...nodeProps({ id: "gvp-1", type: "generate-video-pro", data: generateVideoProData(overrides) })} />,
  )
}

const BASE_RESULT: GeneratedResult = {
  url: "https://cdn.example.com/video.mp4",
  jobId: "job-1",
  timestamp: "2026-08-03T00:00:00.000Z",
}

/**
 * A result carrying the rewrites the job recorded. `GeneratedResult` does not
 * declare `contentPolicyRewrites`; the node reads it off the active result as
 * `{ contentPolicyRewrites?: ContentPolicyRewriteEntry[] }`.
 */
function rewrittenResult(
  rewrites: ContentPolicyRewriteEntry[],
): GeneratedResult & { readonly contentPolicyRewrites: ContentPolicyRewriteEntry[] } {
  return { ...BASE_RESULT, contentPolicyRewrites: rewrites }
}

describe("GenerateVideoProNode — content-policy rewrite disclosure", () => {
  it("shows an amber notice with the segment numbers when contentPolicyRewrites is populated", () => {
    renderNode({
      executionStatus: "completed",
      generatedVideoUrl: BASE_RESULT.url,
      activeResultIndex: 0,
      generatedResults: [rewrittenResult([{ segment: 2, original: "a", rewritten: "b" }])],
    })

    expect(
      screen.getByText(/Segment 2 prompt was adjusted to pass the provider's content screen\./),
    ).toBeInTheDocument()
  })

  it("keeps the first clip playable and provides a download for every delivered segment", () => {
    const clips = [{ url: BASE_RESULT.url, segment: 1 }, { url: "https://cdn.example.com/part-2.mp4", segment: 2 }]
    renderNode({ executionStatus: "completed", generatedResults: [{ ...BASE_RESULT, unassembledClips: clips }] })
    expect(screen.getByTestId("video-result-overlay")).toBeInTheDocument()
    fireEvent.click(screen.getByText("Download separate clips (2)"))
    expect(screen.getByRole("link", { name: /Play · 2/i })).toHaveAttribute("href", clips[1]!.url)
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
    try {
      fireEvent.click(screen.getByRole("button", { name: /Download · 2/i }))
      // An address on no storage this deployment names keeps the proxy link (lib/video-result-download.ts); the server names the file.
      const anchor = click.mock.instances[0]
      if (!(anchor instanceof HTMLAnchorElement)) throw new Error("Download · 2 clicked no link")
      expect(anchor).toHaveProperty("download", "")
      expect(anchor.href).toContain(`/v1/image-proxy?url=${encodeURIComponent(clips[1]!.url)}&download=1`)
    } finally {
      click.mockRestore()
    }
  })

  it("pluralizes for multiple rewritten segments", () => {
    renderNode({
      executionStatus: "completed",
      generatedVideoUrl: BASE_RESULT.url,
      activeResultIndex: 0,
      generatedResults: [
        rewrittenResult([
          { segment: 2, original: "a", rewritten: "b" },
          { segment: 4, original: "c", rewritten: "d" },
        ]),
      ],
    })

    expect(
      screen.getByText(/Segment 2, 4 prompts were adjusted to pass the provider's content screen\./),
    ).toBeInTheDocument()
  })

  it("renders no notice when contentPolicyRewrites is absent", () => {
    renderNode({
      executionStatus: "completed",
      generatedVideoUrl: BASE_RESULT.url,
      activeResultIndex: 0,
      generatedResults: [{ ...BASE_RESULT }],
    })

    expect(screen.getByTestId("video-result-overlay")).toBeInTheDocument()
    expect(screen.queryByText(/adjusted to pass the provider's content screen/)).toBeNull()
  })
})
