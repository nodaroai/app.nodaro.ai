import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import type { ComponentProps } from "react"
import type * as XyFlow from "@xyflow/react"
import type * as BaseNodeModule from "../base-node"
import type * as HandleWithPopoverModule from "../handle-with-popover"
import type * as RunNodeButtonModule from "../run-node-button"
import type * as AudioResultOverlayModule from "../audio-result-overlay"
import type { GenerateMusicData } from "@/types/nodes"
import { nodeProps } from "@/test-utils/typed-mocks"

const { workflowStoreSplit } = await vi.hoisted(() => import("@/test-utils/typed-mocks-nodes"))

// ---------------------------------------------------------------------------
// Mocks — all declared before component imports
// ---------------------------------------------------------------------------

vi.mock("@xyflow/react", () => ({
  Position: { Top: "top", Bottom: "bottom", Left: "left", Right: "right" },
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
}))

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

vi.mock("../handle-with-popover", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../handle-with-popover")>()),
  HandleWithPopover: ({ nodeType, handleId, type, color, label }: ComponentProps<typeof HandleWithPopoverModule.HandleWithPopover>) => (
    <div
      data-testid={`handle-popover-${type}-${handleId}`}
      data-node-type={nodeType}
      data-handle-id={handleId}
      data-type={type}
      data-color={color}
      data-label={label}
    />
  ),
}))

vi.mock("../run-node-button", () => ({
  RunNodeButton: (props: ComponentProps<typeof RunNodeButtonModule.RunNodeButton>) => (
    <div data-testid="run-node-button" data-credits={props.credits} data-node-id={props.nodeId} />
  ),
}))

// Partial mock: stub the icons this test cares about, but fall back to the real
// exports for everything else (e.g. the bottom-strip icons Sparkles/Languages/
// Pencil/Paintbrush/Settings2 pulled in via NodeQuickStrip) so adding an icon to
// the strip can never crash this test at import.
vi.mock("lucide-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("lucide-react")>()
  const I = (p: Record<string, unknown>) => <span data-testid="mock-icon" {...p} />
  return { ...actual, Music: I, Loader2: I, AlertCircle: I, X: I, AudioLines: I, Volume2: I, Type: I, LayoutGrid: I, Sparkles: I }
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

vi.mock("@/components/ui/delete-confirmation-dialog", () => ({
  DeleteConfirmationDialog: () => null,
}))

vi.mock("../audio-result-overlay", () => ({
  AudioResultOverlay: ({ url }: ComponentProps<typeof AudioResultOverlayModule.AudioResultOverlay>) => (
    <div data-testid="audio-overlay"><audio src={url} controls><track kind="captions" /></audio></div>
  ),
}))

// ---------------------------------------------------------------------------
// Component import (after all mocks)
// ---------------------------------------------------------------------------

import { GenerateMusicNode } from "../generate-music-node"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Renders the node with `data` in place of the default (not merged over it). The cases leave
 *  out what they don't test, so the data is partial: the node's own defaults are not filled in. */
function renderNode({ id = "music-1", data = { label: "Generate Music" } }: { id?: string; data?: Partial<GenerateMusicData> } = {}) {
  return render(<GenerateMusicNode {...nodeProps({ id, type: "generate-music", data })} />)
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("GenerateMusicNode", () => {
  it("renders with empty data and shows placeholder music icon", () => {
    renderNode()
    expect(screen.getByTestId("base-node")).toBeInTheDocument()
    // Placeholder dashed border area is visible (idle, no audio)
    const baseNode = screen.getByTestId("base-node")
    expect(baseNode.querySelector(".border-dashed")).toBeInTheDocument()
  })

  it("renders audio element when generatedAudioUrl is present", () => {
    renderNode({
      data: {
        label: "Generate Music",
        generatedAudioUrl: "https://example.com/song.mp3",
        // timestamp: required by GeneratedResult; the node does not read it.
        generatedResults: [{ url: "https://example.com/song.mp3", jobId: "j1", timestamp: "2026-01-01T00:00:00.000Z" }],
        activeResultIndex: 0,
      },
    })
    const audio = document.querySelector("audio")
    expect(audio).toBeTruthy()
    expect(audio!.getAttribute("src")).toBe("https://example.com/song.mp3")
  })

  it("shows spinner when running", () => {
    renderNode({
      data: { label: "Generate Music", executionStatus: "running" },
    })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-is-running", "true")
    const baseNode = screen.getByTestId("base-node")
    expect(baseNode.querySelector(".animate-spin")).toBeInTheDocument()
  })

  it("shows error message when failed", () => {
    renderNode({
      data: {
        label: "Generate Music",
        executionStatus: "failed",
        errorMessage: "Generation timeout",
      },
    })
    expect(screen.getByText("Failed")).toBeInTheDocument()
    expect(screen.getByText("Generation timeout")).toBeInTheDocument()
  })

  it("passes correct category to BaseNode", () => {
    renderNode()
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-category", "ai")
  })

  it("passes node id to BaseNode", () => {
    renderNode({ id: "music-99" })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-id", "music-99")
  })

  it("has correct typed handles (prompt + ref-audio + audio-style targets, audio source)", () => {
    renderNode()
    const prompt = screen.getByTestId("handle-popover-target-prompt")
    expect(prompt).toHaveAttribute("data-node-type", "generate-music")
    expect(prompt).toHaveAttribute("data-color", "#3B82F6")

    const refAudio = screen.getByTestId("handle-popover-target-ref-audio")
    expect(refAudio).toHaveAttribute("data-color", "#F59E0B")

    const audioStyle = screen.getByTestId("handle-popover-target-audio-style")
    expect(audioStyle).toHaveAttribute("data-color", "#F59E0B")

    const audio = screen.getByTestId("handle-popover-source-audio")
    expect(audio).toHaveAttribute("data-type", "source")
    expect(audio).toHaveAttribute("data-color", "#F59E0B")
  })
})
