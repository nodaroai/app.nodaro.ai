// The Speaker Map node's face: its five pips, what it asks for when empty, and
// one line per speaker after a run — the camera by its place in the run's recordings.
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, cleanup } from "@testing-library/react"
import type { ComponentProps } from "react"
import type { SpeakerMapResult } from "@nodaro/shared/edl"
import type * as BaseNodeModule from "@/components/nodes/base-node"
import type * as HandleWithPopoverModule from "@/components/nodes/handle-with-popover"
import type { WorkflowState } from "@/hooks/use-workflow-store"
import type { SpeakerMapData } from "../types"
import { nodeProps } from "@/test-utils/typed-mocks"

const { workflowStore } = await vi.hoisted(() => import("@/test-utils/typed-mocks"))

const store = vi.hoisted(() => ({
  updateNodeData: vi.fn<WorkflowState["updateNodeData"]>(),
  runSingleNode: vi.fn<NonNullable<WorkflowState["runSingleNode"]>>(),
  selectNode: vi.fn<WorkflowState["selectNode"]>(),
  openFreeCut: vi.fn<WorkflowState["openFreeCut"]>(),
  selectedNodeId: null,
  videoAutoplay: false,
}))

vi.mock("@xyflow/react", () => ({ Position: { Top: "top", Bottom: "bottom", Left: "left", Right: "right" } }))
vi.mock("@/components/nodes/base-node", () => ({ BaseNode: ({ children }: ComponentProps<typeof BaseNodeModule.BaseNode>) => <div data-testid="base-node">{children}</div> }))
vi.mock("@/components/nodes/handle-with-popover", () => ({
  HandleWithPopover: ({ handleId, type, label }: ComponentProps<typeof HandleWithPopoverModule.HandleWithPopover>) => <div data-testid={`pip-${type}-${handleId}`}>{label}</div>,
}))
vi.mock("@/components/nodes/run-node-button", () => ({ RunNodeButton: () => null }))
vi.mock("@/components/nodes/editable-node-label", () => ({ EditableNodeLabel: () => null }))
vi.mock("@/components/nodes/node-job-progress", () => ({ NodeJobProgress: () => null }))
vi.mock("@/hooks/use-model-credit-cost", () => ({ useModelCredits: () => 10 }))
vi.mock("lucide-react", () => new Proxy({}, {
  get: (_t, prop) => (typeof prop === "string" && prop !== "then" ? () => null : undefined),
  has: () => true,
}))
vi.mock("@/hooks/use-workflow-store", () => ({ useWorkflowStore: workflowStore(store) }))

import { NodeComponent as SpeakerMapNode } from "../node"
import { translate } from "@/lib/i18n"

const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) => translate("en", key, vars)
const renderNode = (data: Partial<SpeakerMapData>) =>
  render(<SpeakerMapNode {...nodeProps({ id: "map", type: "speaker-map", data: { label: "Speaker Map", fieldMappings: {}, ...data } })} />)
const RESULT: SpeakerMapResult = {
  version: 1,
  speakerMap: { A: "camB", B: "" },
  confidence: { A: { camera: "camB", marginDb: 7.5 }, B: { camera: "", marginDb: 1.2 } },
  notes: ['"camC": heard none of the speakers\' turns'],
  edl: { version: 1, clock: "master", sources: [{ id: "camA", url: "https://m/a.mp4", kind: "video" }, { id: "camB", url: "https://m/b.mp4", kind: "video" }, { id: "camC", url: "https://m/c.mp4", kind: "video" }], segments: [{ id: "whole", inMs: 0, outMs: 1000, video: "camA" }] },
}

afterEach(() => cleanup())

describe("SpeakerMapNode", () => {
  it("its pips: Cameras, Offsets and Transcript in; the map and the edit out", () => {
    renderNode({})
    for (const id of ["sources", "offsets", "transcript"]) expect(screen.getByTestId(`pip-target-${id}`)).toBeTruthy()
    expect(screen.getByTestId("pip-source-json").textContent).toBe(t("node.speakerMapResult"))
    expect(screen.getByTestId("pip-source-edl").textContent).toBe(t("node.speakerMapEdit"))
  })

  it("empty: asks for the cameras and a transcript", () => {
    renderNode({})
    expect(screen.getByText(t("node.speakerMapConnect"))).toBeTruthy()
  })

  it("after a run: one line per speaker in first-heard order, the camera by its place in the run's recordings; the notes counted", () => {
    renderNode({ executionStatus: "completed", generatedJson: RESULT })
    expect(screen.getByText("Speaker 1 → Camera 2")).toBeTruthy()
    expect(screen.getByText("Speaker 2 → no clear camera")).toBeTruthy()
    expect(screen.getByText(t("node.speakerMapNotes", { count: 1 }))).toBeTruthy()
  })

  it("a result that is not a Speaker Map result shows nothing of it", () => {
    // A malformed result (a camera that is not a string, no version) is outside SpeakerMapResult on purpose.
    renderNode({ executionStatus: "completed", generatedJson: { speakerMap: { A: 7 } } as unknown as SpeakerMapResult })
    expect(screen.getByText(t("node.speakerMapConnect"))).toBeTruthy()
  })
})
