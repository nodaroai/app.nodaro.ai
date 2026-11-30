/**
 * A price that depends on a length the editor does not know yet (Video Mask's
 * clip, Mask Composite's foreground) shows as a RANGE — from the cheapest row
 * up to the most it can cost — with a tooltip that says the video's length
 * decides it (decided 2026-10-12: "should be up to X"). Speech keeps its text tooltip.
 */
import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import type { ComponentProps } from "react"
import type * as XyFlow from "@xyflow/react"
import type * as AltKeyModule from "@/hooks/use-alt-key"
import type { WorkflowState } from "@/hooks/use-workflow-store"
import type { WorkflowNode } from "@/types/nodes"
import { workflowNode } from "@/test-utils/typed-mocks"

const { selectorStore } = await vi.hoisted(() => import("@/test-utils/typed-mocks"))

type AltKeyState = ReturnType<typeof AltKeyModule.useAltKeyStore.getState>

vi.mock("@xyflow/react", () => ({
  Position: { Top: "top", Bottom: "bottom", Left: "left", Right: "right" },
  Handle: ({ id, type }: ComponentProps<typeof XyFlow.Handle>) => <div data-testid={`handle-${id}`} data-type={type} />,
  NodeToolbar: ({ children }: ComponentProps<typeof XyFlow.NodeToolbar>) => <div data-testid="node-toolbar">{children}</div>,
  NodeResizeControl: ({ position }: ComponentProps<typeof XyFlow.NodeResizeControl>) => <div data-testid="resize-control" data-position={position} />,
  useStore: selectorStore<Pick<XyFlow.ReactFlowState, "transform">>({ transform: [0, 0, 1] }),
  useUpdateNodeInternals: () => () => {},
}))
vi.mock("../custom-handle", () => ({ CustomHandle: () => <div data-testid="zoom-handle" /> }))
vi.mock("@/components/editor/mobile-canvas-context", () => ({ useMobileCanvas: () => ({ isMobile: false }) }))
vi.mock("@/hooks/use-alt-key", () => ({ useAltKeyStore: selectorStore<Pick<AltKeyState, "pressed">>({ pressed: false }) }))
vi.mock("@/components/editor/workflow-editor/use-node-insert-animation", () => ({ useNodeInsertAnimation: () => undefined }))
vi.mock("../node-policy-overlay", () => ({ NodePolicyOverlay: () => <div data-testid="policy-overlay" /> }))
vi.mock("lucide-react", () => new Proxy({}, {
  get: (_t, prop) => (typeof prop === "string" && prop !== "then" ? () => null : undefined),
  has: () => true,
}))

/** The part of the workflow store BaseNode reads here. */
type StoreSlice = Pick<WorkflowState, "nodes" | "updateNodeWithData" | "newNodeIds" | "clearNewNode" | "selectedNodeId">
/** What BaseNode hands `setState`: a patch, or a function of the state that returns one. */
type StorePatch = Partial<StoreSlice> | ((s: StoreSlice) => Partial<StoreSlice>)

/** A small stateful store: one node with the size a person once dragged it to. */
const store = vi.hoisted(() => {
  const fresh = (nodes: WorkflowNode[]): StoreSlice => ({ nodes, updateNodeWithData: () => {}, newNodeIds: new Set<string>(), clearNewNode: () => {}, selectedNodeId: null })
  let state = fresh([])
  const api = {
    reset(node: WorkflowNode) {
      state = fresh([node])
    },
    getState: () => state,
    setState: (patch: StorePatch) => {
      state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) }
    },
    node: () => state.nodes[0]!,
  }
  return api
})
vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: Object.assign(<T,>(selector: (s: StoreSlice) => T) => selector(store.getState()), { getState: store.getState, setState: store.setState }),
}))

vi.mock("@/lib/edition", async (orig) => ({ ...(await orig<typeof import("@/lib/edition")>()), hasCredits: () => true }))

import { BaseNode } from "../base-node"

describe("BaseNode credit range", () => {
  it("a length-priced node shows min–max with the video-length tooltip", () => {
    store.reset(workflowNode("n1", "video-mask"))
    render(<BaseNode id="n1" label="Video Mask" icon={<span />} category="ai" handles={[]} creditsRange={{ min: 50, max: 2825 }} creditsRangeBasis="length" />)
    const badge = screen.getByTestId("node-credits-range")
    expect(badge.textContent).toBe("50–2825cr")
    expect(badge.getAttribute("title")).toBe("From 50 up to 2825 credits — priced by the video's length when it runs")
  })
  it("speech keeps the text tooltip", () => {
    store.reset(workflowNode("n1", "text-to-speech"))
    render(<BaseNode id="n1" label="Speech" icon={<span />} category="ai" handles={[]} creditsRange={{ min: 8, max: 80 }} />)
    expect(screen.getByTestId("node-credits-range").getAttribute("title")).toContain("text that arrives at run time")
  })
})
