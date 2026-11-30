// The Tighten Episode node's face: what it asks for when empty, the episode it
// plays when done, and Continue on a failed run (a from-failed continuation of
// its own run, then the node runs again).
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, cleanup } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ComponentProps } from "react"
import type * as XyFlow from "@xyflow/react"
import type * as BaseNodeModule from "@/components/nodes/base-node"
import type * as HandleWithPopoverModule from "@/components/nodes/handle-with-popover"
import type * as RenderReviewBarModule from "@/components/render/render-review-bar"
import type { WorkflowState } from "@/hooks/use-workflow-store"
import type { GeneratedResult } from "@/types/nodes"
import type { TightenEpisodeData } from "../types"
import { nodeProps } from "@/test-utils/typed-mocks"

const { workflowNode, workflowStore } = await vi.hoisted(() => import("@/test-utils/typed-mocks"))

const store = vi.hoisted(() => ({
  updateNodeData: vi.fn<WorkflowState["updateNodeData"]>(),
  runSingleNode: vi.fn<NonNullable<WorkflowState["runSingleNode"]>>(),
  nodes: [workflowNode("t1", "tighten-episode")],
  edges: [],
}))
const fanOut = vi.hoisted(() => ({ listDriven: false }))
const pips = vi.hoisted(() => ({ masterShown: true }))
vi.mock("@/hooks/use-target-handle-shown", () => ({ useTargetHandleShown: (_id: string, _type: string, handle: string) => handle !== "masterAudio" || pips.masterShown }))

vi.mock("@xyflow/react", () => ({
  Position: { Top: "top", Bottom: "bottom", Left: "left", Right: "right" },
  Handle: ({ type, id }: ComponentProps<typeof XyFlow.Handle>) => <div data-testid={`handle-${type}-${id}`} />,
  NodeResizer: () => null,
  useStore: vi.fn(() => 1),
  useNodeId: vi.fn(() => "t1"),
  useUpdateNodeInternals: vi.fn(() => () => {}),
  useConnection: vi.fn(() => ({ inProgress: false, fromHandle: null, fromNode: null })),
}))
vi.mock("@/components/nodes/base-node", () => ({
  BaseNode: ({ children }: ComponentProps<typeof BaseNodeModule.BaseNode>) => <div data-testid="base-node">{children}</div>,
}))
vi.mock("@/components/nodes/handle-with-popover", () => ({
  HandleWithPopover: ({ handleId, type, label, top }: ComponentProps<typeof HandleWithPopoverModule.HandleWithPopover>) => <div data-testid={`pip-${type}-${handleId}`} data-top={top}>{label}</div>,
  HANDLE_COLORS: { video: "#000", audio: "#111" },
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
vi.mock("@/hooks/use-result-aspect-ratio", () => ({
  useResultAspectRatio: () => ({ aspectRatio: undefined, onLoadDimensions: () => {} }),
}))
vi.mock("@/components/render/render-review-bar", () => ({ RenderReviewBar: ({ busy }: ComponentProps<typeof RenderReviewBarModule.RenderReviewBar>) => <div data-testid="render-review-bar" data-busy={String(busy)} /> }))
vi.mock("@/components/editor/workflow-editor/use-case-render-final-set", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/editor/workflow-editor/use-case-render-final-set")>()),
  usecaseListDriven: () => fanOut.listDriven,
}))
vi.mock("@/components/render/review-cut-button", () => ({ ReviewCutButton: () => null }))

import { NodeComponent as TightenEpisodeNode } from "../node"
import { translate } from "@/lib/i18n"

const t = (key: Parameters<typeof translate>[1]) => translate("en", key)

function renderNode(data: TightenEpisodeData) {
  return render(<TightenEpisodeNode {...nodeProps({ id: "t1", type: "tighten-episode", data })} />)
}

/** The job of a finished take whose run the test does not look at. */
const TAKE_JOB = "job-take"

afterEach(() => {
  cleanup()
  store.updateNodeData.mockReset()
  store.runSingleNode.mockReset()
  fanOut.listDriven = false
  pips.masterShown = true
})

describe("TightenEpisodeNode", () => {
  it("empty: asks for a recording", () => {
    renderNode({ label: "Tighten Episode", fieldMappings: {} })
    expect(screen.getByText(t("node.tightenConnectRecording"))).toBeInTheDocument()
  })

  it("its pips: Recordings (top), Master audio (middle) and Music (bottom) in — the label tables' keys — the episode and its edit out", () => {
    renderNode({ label: "T", fieldMappings: {} })
    expect(screen.getByTestId("pip-target-media").textContent).toBe("Recordings")
    expect(screen.getByTestId("pip-target-masterAudio").textContent).toBe("Master audio")
    expect(screen.getByTestId("pip-target-music").textContent).toBe("Music")
    expect(["media", "masterAudio", "music"].map((h) => screen.getByTestId(`pip-target-${h}`).getAttribute("data-top"))).toEqual(["24px", "50%", "calc(100% - 24px)"])
    expect(screen.getByTestId("pip-source-media").textContent).toBe(t("node.tightenEpisodeVideo"))
    expect(screen.getByTestId("pip-source-json").textContent).toBe(t("node.tightenPlan"))
  })

  it("no Master audio pip for a viewer it is withheld from (Speaker Map not available, and nothing wired to it)", () => {
    pips.masterShown = false
    renderNode({ label: "T", fieldMappings: {} })
    expect(screen.queryByTestId("pip-target-masterAudio")).toBeNull()
    expect(screen.getByTestId("pip-target-music")).toBeInTheDocument()
  })

  it("under a multicam take, the camera note: a speaker with no clear camera, and recordings that could not be lined up", () => {
    renderNode({
      label: "T", fieldMappings: {}, executionStatus: "completed", generatedVideoUrl: "https://r2/ep.mp4", generatedResults: [{ url: "https://r2/ep.mp4", quality: "final", jobId: TAKE_JOB, timestamp: "t" }],
      useCaseCameras: { speakers: [{ speaker: "speaker_1", ordinal: 1, camera: null, marginDb: 0.4 }, { speaker: "speaker_0", ordinal: 2, camera: 2, marginDb: 7 }], syncNotes: ["weak"], mapNotes: [] },
    })
    expect(screen.getByText(translate("en", "node.usecaseCameraUnclear", { n: 1 }))).toBeInTheDocument()
    expect(screen.getByText(t("node.usecaseCameraSyncWeak"))).toBeInTheDocument()
  })

  it("no cameras report: no note", () => {
    renderNode({ label: "T", fieldMappings: {}, executionStatus: "completed", generatedVideoUrl: "https://r2/ep.mp4", generatedResults: [{ url: "https://r2/ep.mp4", quality: "final", jobId: TAKE_JOB, timestamp: "t" }] })
    expect(screen.queryByTestId("use-case-camera-note")).toBeNull()
  })

  it("a finished video episode plays", () => {
    renderNode({ label: "T", fieldMappings: {}, executionStatus: "completed", generatedVideoUrl: "https://r2/ep.mp4", generatedResults: [{ url: "https://r2/ep.mp4", quality: "final", jobId: TAKE_JOB, timestamp: "t" }] })
    expect(document.querySelector("video")?.getAttribute("src")).toBe("https://r2/ep.mp4")
  })

  it("a finished audio episode plays as audio, and its media pip says so", () => {
    renderNode({ label: "T", fieldMappings: {}, executionStatus: "completed", output: "audio", generatedAudioUrl: "https://r2/ep.m4a", generatedResults: [{ url: "https://r2/ep.m4a", jobId: TAKE_JOB, timestamp: "t" }] })
    expect(document.querySelector("video")).toBeNull()
    expect(document.querySelector("audio")?.getAttribute("src")).toBe("https://r2/ep.m4a")
    expect(screen.getByTestId("pip-source-media").textContent).toBe(t("node.tightenEpisodeAudio"))
  })

  it("a failed run offers Continue, which runs the node as a from-failed continuation of its job — that run's option, never node data", async () => {
    renderNode({ label: "T", fieldMappings: {}, executionStatus: "failed", errorMessage: "Apply Cut: boom", useCaseJobId: "job-0" })
    expect(screen.getByText("Apply Cut: boom")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: t("node.tightenContinue") }))
    expect(store.runSingleNode).toHaveBeenCalledWith("t1", { usecaseContinue: { mode: "from-failed", jobId: "job-0" } })
    // Nothing is written on the node: a click that never starts leaves no continuation behind.
    expect(store.updateNodeData).not.toHaveBeenCalledWith("t1", expect.objectContaining({ useCaseContinue: expect.anything() }))
  })

  it("a failed run that never started its job offers no Continue", () => {
    renderNode({ label: "T", fieldMappings: {}, executionStatus: "failed", errorMessage: "boom" })
    expect(screen.queryByRole("button", { name: t("node.tightenContinue") })).toBeNull()
  })

  it("the take on show plays as its own file's medium — an audio take beside a stale video URL is audio", () => {
    renderNode({
      label: "T", fieldMappings: {}, executionStatus: "completed",
      generatedVideoUrl: "https://r2/old.mp4", generatedAudioUrl: "https://r2/ep.m4a",
      generatedResults: [{ url: "https://r2/ep.m4a", jobId: TAKE_JOB, timestamp: "t" }, { url: "https://r2/old.mp4", jobId: TAKE_JOB, timestamp: "t" }], activeResultIndex: 0,
    })
    expect(document.querySelector("audio")?.getAttribute("src")).toBe("https://r2/ep.m4a")
    expect(document.querySelector("video")).toBeNull()
  })

  const preview = { label: "T", fieldMappings: {}, executionStatus: "completed", generatedVideoUrl: "https://r2/p.mp4", generatedResults: [{ url: "https://r2/p.mp4", quality: "proxy", jobId: "00000000-0000-4000-8000-000000000001", timestamp: "t" }] } satisfies TightenEpisodeData

  it("a Preview take of a run it can continue offers Render final", () => {
    renderNode({ ...preview, useCaseJobId: "00000000-0000-4000-8000-000000000001" })
    expect(screen.getByTestId("render-review-bar")).toBeInTheDocument()
  })

  it("a click that queued the run keeps the bar, busy — it does not vanish", () => {
    // "pending" is outside TightenEpisodeData's executionStatus on purpose: the store writes it while a run starts, and the node reads it.
    renderNode({ ...preview, executionStatus: "pending" as unknown as TightenEpisodeData["executionStatus"] })
    expect(screen.getByTestId("render-review-bar").getAttribute("data-busy")).toBe("true")
  })

  it("no Render final when the take names no run", () => {
    // A take that names no run (no jobId) is outside GeneratedResult on purpose: an older take, as the canvas may still hold one.
    renderNode({ ...preview, useCaseJobId: "00000000-0000-4000-8000-000000000001", generatedResults: [{ url: "https://r2/p.mp4", quality: "proxy", timestamp: "t" } as unknown as GeneratedResult] })
    expect(screen.queryByTestId("render-review-bar")).toBeNull()
  })

  it("a failed run under an earlier Preview offers Continue only — never Render final beside it", () => {
    renderNode({ ...preview, executionStatus: "failed", errorMessage: "boom", useCaseJobId: "00000000-0000-4000-8000-000000000002" })
    expect(screen.getByRole("button", { name: t("node.tightenContinue") })).toBeInTheDocument()
    expect(screen.queryByTestId("render-review-bar")).toBeNull()
  })

  it("a Final on show (review off, or a Render final done) offers no Render final", () => {
    renderNode({ ...preview, useCaseJobId: "00000000-0000-4000-8000-000000000001", generatedResults: [{ url: "https://r2/f.mp4", quality: "final", jobId: "00000000-0000-4000-8000-00000000000f", timestamp: "t" }] })
    expect(screen.queryByTestId("render-review-bar")).toBeNull()
  })

  it("a list-driven node (one run per item) offers neither Render final nor Continue", () => {
    fanOut.listDriven = true
    renderNode({ ...preview, useCaseJobId: "00000000-0000-4000-8000-000000000001" })
    expect(screen.queryByTestId("render-review-bar")).toBeNull()
    cleanup()
    renderNode({ label: "T", fieldMappings: {}, executionStatus: "failed", errorMessage: "boom", useCaseJobId: "job-0" })
    expect(screen.queryByRole("button", { name: t("node.tightenContinue") })).toBeNull()
  })

  it("a failed run under an earlier take keeps the take and shows a compact strip", () => {
    renderNode({ ...preview, executionStatus: "failed", errorMessage: "boom", useCaseJobId: "job-0", generatedResults: [{ url: "https://r2/p.mp4", quality: "final", jobId: TAKE_JOB, timestamp: "t" }] })
    expect(screen.getByText("boom")).toBeInTheDocument()
    const strip = screen.getByText("boom").closest("div.bg-red-500\\/5")!
    expect(strip.className).not.toMatch(/flex-1/)
  })

  it("a refused Render final shows its words in the reader's language, and offers no Continue", () => {
    renderNode({ ...preview, executionStatus: "failed", errorMessage: "Already rendered with this edit.", errorCode: "render_final_already_rendered", useCaseJobId: "job-0" })
    expect(screen.getByText(t("runContinuation.alreadyRendered"))).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: t("node.tightenContinue") })).toBeNull()
  })
})
