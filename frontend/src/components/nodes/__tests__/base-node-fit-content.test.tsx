/**
 * `fitContent`: a content-driven card (a feed, a scrape) never keeps a stored
 * height. React Flow applies `node.height` to the node wrapper and the body
 * clips behind it — Asaf's feed node carried height 565 from an older, shorter
 * card, and the new card's arrows, thumbnails and "View all" fell below the
 * edge (2026-10-06). The width a person chose stays.
 */
import { describe, it, expect, vi } from "vitest"
import { render } from "@testing-library/react"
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

import { BaseNode } from "../base-node"

const resized = () => workflowNode("n1", "telegram-channel-feed", {}, { width: 602, height: 565, className: "rf-resized", measured: { width: 602, height: 565 } })

describe("BaseNode fitContent", () => {
  it("drops a stored height so the card is as tall as its content — the width a person chose stays", () => {
    store.reset(resized())
    render(<BaseNode id="n1" label="Feed" icon={<span />} category="input" handles={[]} fitContent />)
    expect(store.node().height).toBeUndefined()
    expect(store.node().width).toBe(602)
    expect(store.node().className).toBe("rf-resized")
  })

  it("without fitContent a stored height is respected (every other card)", () => {
    store.reset(resized())
    render(<BaseNode id="n1" label="Feed" icon={<span />} category="input" handles={[]} />)
    expect(store.node().height).toBe(565)
  })
})
