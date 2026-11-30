import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import type { ComponentProps } from "react"
import type * as XyFlow from "@xyflow/react"
import { DEFAULT_TTS_PROVIDER } from "@nodaro/shared/models"
import type * as BaseNodeModule from "../base-node"
import type * as HandleWithPopoverModule from "../handle-with-popover"
import type * as RunNodeButtonModule from "../run-node-button"
import type * as AudioResultOverlayModule from "../audio-result-overlay"
import type { TextToSpeechData } from "@/types/nodes"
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
  BaseNode: ({ children, label, category, credits, creditsRange, id, isRunning, handles }: ComponentProps<typeof BaseNodeModule.BaseNode>) => (
    <div
      data-testid="base-node"
      data-label={label}
      data-category={category}
      data-credits={credits}
      data-credits-range={creditsRange ? `${creditsRange.min}-${creditsRange.max}` : undefined}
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
  return { ...actual, Mic: I, Loader2: I, AlertCircle: I, X: I, Volume2: I, Type: I, LayoutGrid: I }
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

// Records the flat row the node prices (the real `speechFlatId` over the data
// the node hands the hook), so a test can check it is the model the node runs
// as; a connected text answers a range, the way the hook does under length pricing.
const pricedModel = vi.hoisted(() => ({ ids: [] as string[] }))
vi.mock("@/ee/hooks/use-speech-pricing", async () => {
  const { speechFlatId } = await import("@/lib/speech-estimate")
  return {
    useSpeechPricing: (_id: string, type: string, data: Record<string, unknown>) => {
      pricedModel.ids.push(speechFlatId(type, data))
      if (data.textSource === "connected") return { credits: 400, exact: false, range: { min: 32, max: 400 } }
      return { credits: 1, exact: true }
    },
  }
})

vi.mock("@/lib/tts-voices", () => ({
  getVoiceName: vi.fn(() => "Rachel"),
}))

vi.mock("@/components/ui/delete-confirmation-dialog", () => ({
  DeleteConfirmationDialog: () => null,
}))

vi.mock("../audio-result-overlay", () => ({
  AudioResultOverlay: ({ url }: ComponentProps<typeof AudioResultOverlayModule.AudioResultOverlay>) => (
    <div data-testid="audio-overlay"><audio src={url} controls><track kind="captions" /></audio></div>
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

// ---------------------------------------------------------------------------
// Component import (after all mocks)
// ---------------------------------------------------------------------------

import { TextToSpeechNode } from "../text-to-speech-node"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Renders the node with `data` in place of the default (not merged over it). The data is
 *  partial on purpose: the first case is a node with no stored model at all. */
function renderNode({ id = "tts-1", data = { label: "Text to Speech" } }: { id?: string; data?: Partial<TextToSpeechData> } = {}) {
  return render(<TextToSpeechNode {...nodeProps({ id, type: "text-to-speech", data })} />)
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("TextToSpeechNode", () => {
  it("prices a node with no stored model as the default speech model it runs as (not turbo)", () => {
    pricedModel.ids = []
    renderNode()
    expect(DEFAULT_TTS_PROVIDER).toBe("elevenlabs-v4")
    expect(pricedModel.ids.length).toBeGreaterThan(0)
    expect(new Set(pricedModel.ids)).toEqual(new Set([DEFAULT_TTS_PROVIDER]))
  })

  it("prices a node with a stored model as that model", () => {
    pricedModel.ids = []
    renderNode({ data: { label: "Text to Speech", provider: "elevenlabs-turbo" } })
    expect(new Set(pricedModel.ids)).toEqual(new Set(["elevenlabs-turbo"]))
  })

  // Speech by length (decided 2026-10-06): a text that arrives at run time is a
  // RANGE on the pill (floor … ceiling), shown instead of one number.
  it("a connected text shows the range chip instead of a number", () => {
    renderNode({ data: { label: "Text to Speech", textSource: "connected", provider: "elevenlabs-v4" } })
    const baseNode = screen.getByTestId("base-node")
    expect(baseNode).toHaveAttribute("data-credits-range", "32-400")
    expect(baseNode.getAttribute("data-credits")).toBeNull()
  })

  it("a literal text shows one number and no range", () => {
    renderNode({ data: { label: "Text to Speech", textSource: "direct", directText: "hello" } })
    const baseNode = screen.getByTestId("base-node")
    expect(baseNode).toHaveAttribute("data-credits", "1")
    expect(baseNode.getAttribute("data-credits-range")).toBeNull()
  })

  it("renders with empty data and shows placeholder mic icon", () => {
    renderNode()
    expect(screen.getByTestId("base-node")).toBeInTheDocument()
    // Placeholder dashed border area is visible (idle, no audio)
    const baseNode = screen.getByTestId("base-node")
    expect(baseNode.querySelector(".border-dashed")).toBeInTheDocument()
  })

  it("renders audio element when generatedAudioUrl is present", () => {
    renderNode({
      data: {
        label: "Text to Speech",
        generatedAudioUrl: "https://example.com/speech.mp3",
        // timestamp: required by GeneratedResult; the node does not read it.
        generatedResults: [{ url: "https://example.com/speech.mp3", jobId: "j1", timestamp: "2026-01-01T00:00:00.000Z" }],
        activeResultIndex: 0,
      },
    })
    const audio = document.querySelector("audio")
    expect(audio).toBeTruthy()
    expect(audio!.getAttribute("src")).toBe("https://example.com/speech.mp3")
  })

  it("shows spinner when running", () => {
    renderNode({
      data: { label: "Text to Speech", executionStatus: "running" },
    })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-is-running", "true")
    const baseNode = screen.getByTestId("base-node")
    expect(baseNode.querySelector(".animate-spin")).toBeInTheDocument()
  })

  it("shows error message when failed", () => {
    renderNode({
      data: {
        label: "Text to Speech",
        executionStatus: "failed",
        errorMessage: "Voice not found",
      },
    })
    expect(screen.getByText("Failed")).toBeInTheDocument()
    expect(screen.getByText("Voice not found")).toBeInTheDocument()
  })

  it("shows provider and voice name in footer", () => {
    renderNode({
      data: {
        label: "Text to Speech",
        provider: "elevenlabs-turbo",
        voiceId: "some-voice-id",
      },
    })
    expect(screen.getByText("elevenlabs-turbo")).toBeInTheDocument()
    expect(screen.getByText("Rachel")).toBeInTheDocument()
  })

  it("passes correct category to BaseNode", () => {
    renderNode()
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-category", "ai")
  })

  it("passes node id to BaseNode", () => {
    renderNode({ id: "tts-55" })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-id", "tts-55")
  })

  it("has correct typed handles (prompt target, audio source)", () => {
    renderNode()
    const prompt = screen.getByTestId("handle-popover-target-prompt")
    expect(prompt).toHaveAttribute("data-node-type", "text-to-speech")
    expect(prompt).toHaveAttribute("data-color", "#3B82F6")
    const audio = screen.getByTestId("handle-popover-source-audio")
    expect(audio).toHaveAttribute("data-node-type", "text-to-speech")
    expect(audio).toHaveAttribute("data-color", "#F59E0B")
  })
})
