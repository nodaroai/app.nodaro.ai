import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, cleanup, act } from "@testing-library/react"
import type { ComponentProps, ReactNode } from "react"
import type * as XyFlow from "@xyflow/react"
import type * as BaseNodeModule from "../base-node"
import type * as LlmOutputViewModule from "../llm-output-view"
import { nodeProps } from "@/test-utils/typed-mocks"

const { workflowStore } = await vi.hoisted(() => import("@/test-utils/typed-mocks"))

// Deliberately NOT mocking @/lib/generate-text-templates here (the sibling
// llm-chat-node.test.tsx does): the whole point is that the real getter
// resolves its labels through the live locale, so the memo()-wrapped node needs
// its own locale subscription to follow a language switch. The workflow-store
// mock below is a plain selector call with no subscription — exactly like React
// Flow's own `data` prop, nothing here re-renders the node on its own.

vi.mock("@xyflow/react", () => ({
  Position: { Top: "top", Bottom: "bottom", Left: "left", Right: "right" },
  NodeResizer: () => null,
  NodeToolbar: ({ children }: ComponentProps<typeof XyFlow.NodeToolbar>) => <div>{children}</div>,
  useStore: vi.fn(() => 1),
  useNodeId: vi.fn(() => "test-node"),
  useUpdateNodeInternals: vi.fn(() => () => {}),
  useReactFlow: vi.fn(() => ({ getNodes: vi.fn(() => []), getEdges: vi.fn(() => []), setNodes: vi.fn(), setEdges: vi.fn() })),
  useConnection: vi.fn(() => ({ inProgress: false, fromHandle: null, fromNode: null })),
}))

vi.mock("../base-node", () => ({
  BaseNode: ({ children, rawToolbarContent, bottomToolbarContent }: ComponentProps<typeof BaseNodeModule.BaseNode>) => (
    <div data-testid="base-node">
      {rawToolbarContent}
      {bottomToolbarContent}
      {children}
    </div>
  ),
}))

vi.mock("../handle-with-popover", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../handle-with-popover")>()),
  HandleWithPopover: () => null,
}))

vi.mock("lucide-react", () => new Proxy({}, {
  get: (_t, prop) => (typeof prop === "string" && prop !== "then" ? () => null : undefined),
  has: () => true,
}))

vi.mock("../llm-output-view", () => ({ LlmOutputView: ({ text }: ComponentProps<typeof LlmOutputViewModule.LlmOutputView>) => <div>{text}</div> }))
vi.mock("../llm-chat-quick-toolbar", () => ({ LlmChatQuickToolbar: () => null }))
vi.mock("../results-thumbnails-panel", () => ({ ResultsThumbnailsPanel: () => null }))
vi.mock("@/ee/hooks/use-model-credits", () => ({ useModelCredits: () => 3 }))
vi.mock("@/components/ui/delete-confirmation-dialog", () => ({ DeleteConfirmationDialog: () => null }))

// One stable state object, as zustand hands out — a fresh object per call would
// give every slice a new identity each render and mask memoization bugs.
// `workflowStore` hands this one object to every selector and to `getState()`.
vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: workflowStore({
    updateNodeData: () => {},
    runSingleNode: () => {},
    userTextTemplates: [],
    nodes: [],
    edges: [],
    selectedNodeId: null,
  }),
}))

vi.mock("react-dom", async () => {
  const actual = await vi.importActual("react-dom")
  return { ...actual, createPortal: (node: ReactNode) => node }
})

import { LLMChatNode } from "../llm-chat-node"
import { useLocaleStore } from "@/lib/locale-store"
import { translate } from "@/lib/i18n"

describe("LLMChatNode template badge locale", () => {
  afterEach(() => {
    cleanup()
    act(() => useLocaleStore.getState().setLocale("en"))
  })

  it("follows a language switch even though the node is memo()-wrapped", () => {
    render(
      <LLMChatNode
        {...nodeProps({ id: "node-1", type: "llm-chat", data: { label: "Generate Text", templateId: "photo-shoot" } })}
      />,
    )
    expect(screen.getByText(translate("en", "txtcfg.tplPhotoShootLabel"))).toBeInTheDocument()
    act(() => useLocaleStore.getState().setLocale("he"))
    expect(screen.getByText(translate("he", "txtcfg.tplPhotoShootLabel"))).toBeInTheDocument()
    expect(screen.queryByText(translate("en", "txtcfg.tplPhotoShootLabel"))).not.toBeInTheDocument()
  })
})
