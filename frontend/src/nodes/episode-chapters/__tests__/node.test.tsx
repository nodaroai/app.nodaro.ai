// The Chapters node's face: what it asks for when empty, the show notes it
// shows (and copies) when done, and Continue on a failed run.
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, cleanup } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ComponentProps } from "react"
import type * as XyFlow from "@xyflow/react"
import type * as BaseNodeModule from "@/components/nodes/base-node"
import type * as HandleWithPopoverModule from "@/components/nodes/handle-with-popover"
import type { WorkflowState } from "@/hooks/use-workflow-store"
import type { EpisodeChaptersData } from "../types"
import { nodeProps } from "@/test-utils/typed-mocks"

const { workflowNode, workflowStore } = await vi.hoisted(() => import("@/test-utils/typed-mocks"))

const copied = vi.hoisted(() => ({ text: undefined as string | undefined }))
const store = vi.hoisted(() => ({
  updateNodeData: vi.fn<WorkflowState["updateNodeData"]>(),
  runSingleNode: vi.fn<NonNullable<WorkflowState["runSingleNode"]>>(),
  nodes: [workflowNode("c1", "episode-chapters")],
  edges: [],
}))
const fanOut = vi.hoisted(() => ({ listDriven: false }))

vi.mock("@xyflow/react", () => ({
  Position: { Top: "top", Bottom: "bottom", Left: "left", Right: "right" },
  Handle: ({ type, id }: ComponentProps<typeof XyFlow.Handle>) => <div data-testid={`handle-${type}-${id}`} />,
  NodeResizer: () => null,
  useStore: vi.fn(() => 1),
  useNodeId: vi.fn(() => "c1"),
  useUpdateNodeInternals: vi.fn(() => () => {}),
  useConnection: vi.fn(() => ({ inProgress: false, fromHandle: null, fromNode: null })),
}))
vi.mock("@/components/nodes/base-node", () => ({
  BaseNode: ({ children }: ComponentProps<typeof BaseNodeModule.BaseNode>) => <div data-testid="base-node">{children}</div>,
}))
vi.mock("@/components/nodes/handle-with-popover", () => ({
  HandleWithPopover: ({ handleId, type, label }: ComponentProps<typeof HandleWithPopoverModule.HandleWithPopover>) => <div data-testid={`pip-${type}-${handleId}`}>{label}</div>,
  HANDLE_COLORS: { video: "#000", audio: "#111", text: "#222" },
}))
vi.mock("@/components/nodes/run-node-button", () => ({ RunNodeButton: () => null }))
vi.mock("@/components/nodes/editable-node-label", () => ({ EditableNodeLabel: () => null }))
vi.mock("@/components/nodes/node-job-progress", () => ({ NodeJobProgress: () => null }))
vi.mock("lucide-react", () => new Proxy({}, {
  get: (_t, prop) => (typeof prop === "string" && prop !== "then" ? () => null : undefined),
  has: () => true,
}))
vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: workflowStore(store),
}))
vi.mock("@/hooks/use-use-case-credits", () => ({ useUseCaseCredits: () => 10 }))
vi.mock("@/components/editor/workflow-editor/use-case-render-final-set", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/editor/workflow-editor/use-case-render-final-set")>()),
  usecaseListDriven: () => fanOut.listDriven,
}))

vi.mock("@/lib/utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/utils")>()),
  copyToClipboard: (text: string) => { copied.text = text },
}))

import { NodeComponent as EpisodeChaptersNode } from "../node"
import { translate } from "@/lib/i18n"

const t = (key: Parameters<typeof translate>[1]) => translate("en", key)

function renderNode(data: EpisodeChaptersData) {
  return render(<EpisodeChaptersNode {...nodeProps({ id: "c1", type: "episode-chapters", data })} />)
}

afterEach(() => {
  cleanup()
  store.updateNodeData.mockReset()
  store.runSingleNode.mockReset()
  fanOut.listDriven = false
  copied.text = undefined
})

describe("EpisodeChaptersNode", () => {
  it("empty: asks for a recording", () => {
    renderNode({ label: "Chapters", fieldMappings: {} })
    expect(screen.getByText(t("node.tightenConnectRecording"))).toBeInTheDocument()
  })

  it("its pips: Recording in (the label tables' key), the show notes and the chapter list out", () => {
    renderNode({ label: "Chapters", fieldMappings: {} })
    expect(screen.getByTestId("pip-target-media").textContent).toBe("Recording")
    expect(screen.getByTestId("pip-source-text").textContent).toBe(t("node.chaptersText"))
    expect(screen.getByTestId("pip-source-json").textContent).toBe(t("node.chaptersList"))
  })

  it("a finished run with no show notes says no chapters were found — it does not ask for a recording", () => {
    renderNode({ label: "Chapters", executionStatus: "completed", generatedText: "", fieldMappings: {} })
    expect(screen.getByText(t("node.chaptersNone"))).toBeInTheDocument()
    expect(screen.queryByText(t("node.tightenConnectRecording"))).toBeNull()
  })

  it("shows the show notes and copies them", async () => {
    renderNode({ label: "Chapters", executionStatus: "completed", generatedText: "0:00 Intro\n12:34 Main", fieldMappings: {} })
    expect(screen.getByText(/0:00 Intro/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: t("node.chaptersCopy") }))
    expect(copied.text).toBe("0:00 Intro\n12:34 Main")
  })

  it("a failed run offers Continue of its own run — that run's option, never node data", async () => {
    renderNode({ label: "Chapters", executionStatus: "failed", errorMessage: "Edit Plan: boom", useCaseJobId: "00000000-0000-4000-8000-000000000001", fieldMappings: {} })
    expect(screen.getByText("Edit Plan: boom")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: t("node.tightenContinue") }))
    expect(store.runSingleNode).toHaveBeenCalledWith("c1", { usecaseContinue: { mode: "from-failed", jobId: "00000000-0000-4000-8000-000000000001" } })
    expect(store.updateNodeData).not.toHaveBeenCalledWith("c1", expect.objectContaining({ useCaseContinue: expect.anything() }))
  })

  it("a run that found no chapters offers no Continue: every step finished, nothing failed to continue from", () => {
    renderNode({ label: "Chapters", executionStatus: "failed", errorMessage: "The plan found no chapters in this recording.", useCaseJobId: "00000000-0000-4000-8000-000000000001", generatedJson: [], fieldMappings: {} })
    expect(screen.getByText("The plan found no chapters in this recording.")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: t("node.tightenContinue") })).toBeNull()
  })

  it("a run that stopped at a step (it kept no chapter list) still offers Continue", () => {
    renderNode({ label: "Chapters", executionStatus: "failed", errorMessage: "Edit Plan: boom", useCaseJobId: "00000000-0000-4000-8000-000000000001", fieldMappings: {} })
    expect(screen.getByRole("button", { name: t("node.tightenContinue") })).toBeInTheDocument()
  })

  it("a failed run that never started its job offers no Continue", () => {
    renderNode({ label: "Chapters", executionStatus: "failed", errorMessage: "boom", fieldMappings: {} })
    expect(screen.queryByRole("button", { name: t("node.tightenContinue") })).toBeNull()
  })

  it("a list-driven node (one run per item) offers no Continue", () => {
    fanOut.listDriven = true
    renderNode({ label: "Chapters", executionStatus: "failed", errorMessage: "boom", useCaseJobId: "job-0", fieldMappings: {} })
    expect(screen.queryByRole("button", { name: t("node.tightenContinue") })).toBeNull()
  })
})
