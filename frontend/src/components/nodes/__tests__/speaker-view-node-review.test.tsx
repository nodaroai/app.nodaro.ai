// Review on the Speaker View node face (C3.4, as on Apply EDL's: A3-5, A6.1):
// Review cut for any take or none; "Edited since this preview" and the Render
// final / Update preview bar while the take on show is a Preview. Until C4 sets
// a price the bar is there but cannot run, says why, and quotes no price.
import { describe, it, expect, vi, afterEach } from "vitest"
// Speaker View is priced since C4 (decided 2026-10-10). The "not priced" gate
// stays (a withdrawn price is one flag), and this file tests it with the flag
// off; `pricing.priced = true` runs the shipped state.
const pricing = vi.hoisted(() => ({ priced: false }))
vi.mock("@nodaro/render-rules", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@nodaro/render-rules")>()
  return { ...actual, get SPEAKER_VIEW_PRICED() { return pricing.priced } }
})

import { render, screen, cleanup } from "@testing-library/react"
import type { ComponentProps } from "react"
import type * as BaseNodeModule from "../base-node"
import type * as HandleWithPopoverModule from "../handle-with-popover"
import type * as NodeQuickStripModule from "../node-quick-strip"
import type { WorkflowState } from "@/hooks/use-workflow-store"
import type { GeneratedResult, SpeakerViewData, WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { dataFactory, nodeProps, workflowNode } from "@/test-utils/typed-mocks"

const { workflowStore } = await vi.hoisted(() => import("@/test-utils/typed-mocks"))

const { store, strip } = vi.hoisted(() => ({
  store: { nodes: [] as WorkflowNode[], edges: [] as WorkflowEdge[], updateNodeData: vi.fn<WorkflowState["updateNodeData"]>() },
  strip: { props: undefined as undefined | ComponentProps<typeof NodeQuickStripModule.NodeQuickStrip> },
}))

vi.mock("@xyflow/react", () => ({
  Position: { Top: "top", Bottom: "bottom", Left: "left", Right: "right" },
  Handle: () => null,
  NodeResizer: () => null,
  useStore: vi.fn(() => 1),
  useNodeId: vi.fn(() => "sv"),
  useUpdateNodeInternals: vi.fn(() => () => {}),
  useConnection: vi.fn(() => ({ inProgress: false, fromHandle: null, fromNode: null })),
}))
vi.mock("../base-node", () => ({ BaseNode: ({ children, topToolbarContent }: ComponentProps<typeof BaseNodeModule.BaseNode>) => <div data-testid="base-node">{topToolbarContent}{children}</div> }))
vi.mock("../handle-with-popover", () => ({ HandleWithPopover: ({ handleId, type }: ComponentProps<typeof HandleWithPopoverModule.HandleWithPopover>) => <i data-testid={`handle-${type}-${handleId}`} />, HANDLE_COLORS: { video: "#000", audio: "#000" } }))
vi.mock("../node-quick-strip", () => ({ NodeQuickStrip: (props: ComponentProps<typeof NodeQuickStripModule.NodeQuickStrip>) => { strip.props = props; return null } }))
vi.mock("../editable-node-label", () => ({ EditableNodeLabel: () => null }))
vi.mock("../node-job-progress", () => ({ NodeJobProgress: () => <span>progress</span> }))
vi.mock("lucide-react", () => new Proxy({}, { get: (_t, prop) => (typeof prop === "string" && prop !== "then" ? () => null : undefined), has: () => true }))
vi.mock("@/hooks/use-workflow-store", () => ({ useWorkflowStore: workflowStore(store) }))
vi.mock("@/hooks/use-render-final", () => ({
  useRenderFinal: () => ({ renderFinal: vi.fn(), updatePreview: vi.fn(), finalCredits: 0, previewCredits: 0, canUpdatePreview: true, canRenderFinal: true, checkPending: false, checking: null }),
}))
vi.mock("@/components/render/review-cut-button", () => ({ ReviewCutButton: ({ renderId }: { renderId: string }) => <i data-testid={`review-cut-${renderId}`} /> }))
vi.mock("@/components/render/edited-since-note", () => ({ EditedSincePreviewNote: ({ renderId }: { renderId: string }) => <i data-testid={`edited-since-${renderId}`} /> }))
vi.mock("@/hooks/use-render-node-credits", () => ({ useRenderNodeCredits: () => 0 }))
vi.mock("@/hooks/use-result-aspect-ratio", () => ({ useResultAspectRatio: () => ({ aspectRatio: undefined, onLoadDimensions: () => {} }) }))

import { SpeakerViewNode } from "../speaker-view-node"
import { translate } from "@/lib/i18n"

const take = (url: string, quality: "proxy" | "final"): GeneratedResult => ({ url, jobId: url, timestamp: "t", quality })
const t = (key: Parameters<typeof translate>[1]) => translate("en", key)

const speakerViewData = dataFactory<SpeakerViewData>({
  label: "Speaker View",
  // required by SpeakerViewData, absent from this test's defaults (the node's defaultData has `{}`)
  fieldMappings: {},
})

function renderNode(data: Partial<SpeakerViewData> = {}) {
  store.nodes = [workflowNode("sv", "speaker-view", data)]
  return render(<SpeakerViewNode {...nodeProps({ id: "sv", type: "speaker-view", data: speakerViewData(data) })} />)
}

afterEach(() => { cleanup(); store.nodes = []; store.edges = [] })

describe("SpeakerViewNode review (C3.4)", () => {
  it("a Preview on show: the review bar, disabled with why and no price, plus Review cut and the edited-since note", () => {
    renderNode({ executionStatus: "completed", generatedResults: [take("p.mp4", "proxy")], generatedVideoUrl: "p.mp4" })
    expect(screen.getByTestId("render-review-refusal").textContent).toBe(t("speakerView.notPriced"))
    for (const name of [/^Render final$/, /^Update preview$/]) expect((screen.getByText(name).closest("button") as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByTestId("review-cut-sv")).toBeTruthy()
    expect(screen.getByTestId("edited-since-sv")).toBeTruthy()
  })

  it("a Final on show: no review bar and no edited-since note, Review cut stays", () => {
    renderNode({ executionStatus: "completed", generatedResults: [take("f.mp4", "final")], generatedVideoUrl: "f.mp4" })
    expect(screen.queryByText(/^Render final$/)).toBeNull()
    expect(screen.queryByTestId("edited-since-sv")).toBeNull()
    expect(screen.getByTestId("review-cut-sv")).toBeTruthy()
  })

  it("no take yet: Review cut only (it hides itself where no review can open)", () => {
    renderNode()
    expect(screen.queryByText(/^Render final$/)).toBeNull()
    expect(screen.getByTestId("review-cut-sv")).toBeTruthy()
  })
})
