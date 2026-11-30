import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import type { ComponentProps } from "react"
import type * as DropdownMenuUi from "@/components/ui/dropdown-menu"

// ---- Mocks ----------------------------------------------------------------

// cancelJob (phase-aware) + abortNodeRun (streaming SSE abort).
const cancelJob = vi.fn((..._a: unknown[]) => Promise.resolve({ success: true, cancelled: 1 }))
const stopGenerateVideoPro = vi.fn((..._a: unknown[]) => Promise.resolve({ jobId: "job-old", stopping: true }))
vi.mock("@/lib/api", () => ({
  cancelJob: (...a: unknown[]) => cancelJob(...a),
  stopGenerateVideoPro: (...a: unknown[]) => stopGenerateVideoPro(...a),
}))

const abortNodeRun = vi.fn((..._a: unknown[]) => {})
vi.mock("@/lib/node-run-abort", () => ({ abortNodeRun: (...a: unknown[]) => abortNodeRun(...a) }))

// Confirm preference helpers — toggled per test via the refs below.
const shouldConfirmDiscard = vi.fn(() => false)
const suppressDiscardConfirm = vi.fn()
vi.mock("@/lib/run-confirm-pref", () => ({
  shouldConfirmDiscard: () => shouldConfirmDiscard(),
  suppressDiscardConfirm: () => suppressDiscardConfirm(),
}))

// Credit edition gate off — keeps the credit span out of the way (irrelevant here).
vi.mock("@/lib/edition", () => ({ hasCredits: () => false }))

// Fan-out resolver / shared repeat helpers are irrelevant to the discard flow.
vi.mock("@/components/editor/workflow-editor/node-input-resolver", () => ({
  getListInputForNode: () => null,
}))
vi.mock("@nodaro/shared/workflow", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@nodaro/shared/workflow")>()
  return {
    ...actual,
    REPEATABLE_NODE_TYPES: new Set<string>(),
    getEffectiveRepeatCount: () => 1,
  }
})

vi.mock("lucide-react", () => {
  const I = (p: Record<string, unknown>) => <span data-testid="mock-icon" {...p} />
  return { FastForward: I, Play: I, Loader2: I, Trash2: I, RotateCcw: I, Save: I, SlidersHorizontal: I }
})

// Thin shells for the Radix UI primitives. jsdom doesn't implement the pointer
// machinery (hasPointerCapture / PointerEvent) that the real DropdownMenu needs,
// so mock them to plain DOM that exercises the same handlers — mirroring how the
// other node tests mock heavy UI (base-node, createPortal, etc.).
vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  // asChild → render the child trigger button directly.
  DropdownMenuTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  // The real content is a focusable menu that handles keys as well as clicks.
  DropdownMenuContent: ({ children, onClick }: ComponentProps<typeof DropdownMenuUi.DropdownMenuContent>) => (
    <div role="menu" tabIndex={-1} data-testid="menu" onClick={onClick} onKeyDown={() => {}}>{children}</div>
  ),
  DropdownMenuItem: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) => (
    <button type="button" onClick={onClick}>{children}</button>
  ),
}))

vi.mock("@/components/ui/alert-dialog", () => ({
  AlertDialog: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? <div data-testid="confirm-dialog">{children}</div> : null,
  AlertDialogContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  AlertDialogHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  AlertDialogFooter: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  AlertDialogTitle: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  AlertDialogDescription: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  AlertDialogCancel: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) => (
    <button type="button" onClick={onClick}>{children}</button>
  ),
  AlertDialogAction: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) => (
    <button type="button" data-testid="confirm-action" onClick={onClick}>{children}</button>
  ),
}))

vi.mock("@/components/ui/checkbox", () => ({
  Checkbox: ({ checked, onCheckedChange }: { checked?: boolean; onCheckedChange?: (v: boolean) => void }) => (
    <input
      type="checkbox"
      aria-label="Don't ask again"
      checked={!!checked}
      onChange={(e) => onCheckedChange?.(e.target.checked)}
    />
  ),
}))

// Workflow store — mutable node data + updateNodeData spy. Mirrors how other
// node tests stub useWorkflowStore (selector + getState).
const updateNodeData = vi.fn()
let storeNode: { id: string; type: string; data: Record<string, unknown> }
function makeStore() {
  const state = {
    nodes: [storeNode],
    edges: [],
    updateNodeData,
  }
  const useWorkflowStore = Object.assign(
    (selector: (s: typeof state) => unknown) => selector(state),
    { getState: () => state },
  )
  return useWorkflowStore
}
vi.mock("@/hooks/use-workflow-store", () => ({
  get useWorkflowStore() {
    return makeStore()
  },
}))

import { RunNodeButton } from "../run-node-button"

const onRun = vi.fn()

function renderRunning(jobId: string | undefined = "job-old", type = "generate-image") {
  storeNode = {
    id: "node-1",
    type,
    data: { executionStatus: "running", currentJobId: jobId },
  }
  return render(
    <RunNodeButton nodeId="node-1" credits={0} isRunning onRun={onRun} />,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  shouldConfirmDiscard.mockReturnValue(false)
})

describe("RunNodeButton — discard run", () => {
  it("Discard clears currentJobId, reverts the node, and cancels the old job (confirm suppressed)", () => {
    renderRunning("job-old")
    fireEvent.click(screen.getByText("Discard"))

    expect(updateNodeData).toHaveBeenCalledWith(
      "node-1",
      expect.objectContaining({ currentJobId: undefined }),
    )
    expect(cancelJob).toHaveBeenCalledWith("job-old")
    expect(abortNodeRun).toHaveBeenCalledWith("node-1")
  })

  it("Run instead discards (clears currentJobId) BEFORE re-running, and runs once (confirm suppressed)", () => {
    renderRunning("job-old")
    fireEvent.click(screen.getByText("Run instead"))

    // Ordering: the revert (clearing currentJobId) must happen before onRun.
    const clearCall = updateNodeData.mock.invocationCallOrder[0]
    const runCall = onRun.mock.invocationCallOrder[0]
    expect(updateNodeData).toHaveBeenCalledWith(
      "node-1",
      expect.objectContaining({ currentJobId: undefined }),
    )
    expect(clearCall).toBeLessThan(runCall)
    expect(onRun).toHaveBeenCalledTimes(1)
    expect(onRun).toHaveBeenCalledWith("node-1")
  })

  it("Confirm dialog gates the action; confirming runs it; 'Don't ask again' suppresses future prompts", () => {
    shouldConfirmDiscard.mockReturnValue(true)
    renderRunning("job-old")

    // Clicking Discard opens the dialog but does NOT run the action yet.
    fireEvent.click(screen.getByText("Discard"))
    expect(screen.getByTestId("confirm-dialog")).toBeInTheDocument()
    expect(cancelJob).not.toHaveBeenCalled()
    expect(updateNodeData).not.toHaveBeenCalled()

    // Tick "Don't ask again", then confirm.
    fireEvent.click(screen.getByLabelText("Don't ask again"))
    fireEvent.click(screen.getByTestId("confirm-action"))

    expect(suppressDiscardConfirm).toHaveBeenCalledTimes(1)
    expect(cancelJob).toHaveBeenCalledWith("job-old")
    expect(updateNodeData).toHaveBeenCalledWith(
      "node-1",
      expect.objectContaining({ currentJobId: undefined }),
    )
  })

  it("does NOT keep a persistent 'Stopping…' pill after Discard", () => {
    renderRunning("job-old")
    fireEvent.click(screen.getByText("Discard"))
    expect(screen.queryByText(/Stopping/)).not.toBeInTheDocument()
  })
})

describe("disabled / disabledReason", () => {
  it("does not fire onRun when disabled, and exposes the reason", () => {
    storeNode = { id: "n1", type: "generate-image", data: {} }
    const onRunLocal = vi.fn()
    render(
      <RunNodeButton
        nodeId="n1"
        isRunning={false}
        onRun={onRunLocal}
        disabled
        disabledReason="kling-3-omni needs an input image"
      />,
    )
    const btn = screen.getByRole("button", { name: /run/i })
    expect(btn).toBeDisabled()
    expect(btn).toHaveAttribute("title", "kling-3-omni needs an input image")
    fireEvent.click(btn)
    expect(onRunLocal).not.toHaveBeenCalled()
  })

  it("still runs when not disabled", () => {
    storeNode = { id: "n1", type: "generate-image", data: {} }
    const onRunLocal = vi.fn()
    render(<RunNodeButton nodeId="n1" isRunning={false} onRun={onRunLocal} />)
    fireEvent.click(screen.getByRole("button", { name: /run/i }))
    expect(onRunLocal).toHaveBeenCalledWith("n1")
  })

  it("does NOT gate the RUNNING branch — Stop/Discard stay reachable even when disabled is set", () => {
    // The precondition being unmet doesn't matter once a run is in flight —
    // `disabled` must never hide Stop/Discard.
    storeNode = { id: "node-1", type: "generate-image", data: { executionStatus: "running", currentJobId: "job-old" } }
    render(
      <RunNodeButton
        nodeId="node-1"
        credits={0}
        isRunning
        onRun={onRun}
        disabled
        disabledReason="kling-3-omni needs an input image"
      />,
    )
    const stopButton = screen.getByRole("button", { name: /stop/i })
    expect(stopButton).not.toBeDisabled()
    fireEvent.click(screen.getByText("Discard"))
    expect(cancelJob).toHaveBeenCalledWith("job-old")
  })
})

describe("RunNodeButton — graceful Stop & keep (segmented engines)", () => {
  it("offers 'Stop & keep' for generate-video-pro; clicking calls stopGenerateVideoPro WITHOUT discarding (no cancel, no abort, no revert)", () => {
    renderRunning("job-old", "generate-video-pro")
    fireEvent.click(screen.getByText(/stop & keep what's rendered/i))

    expect(stopGenerateVideoPro).toHaveBeenCalledWith("job-old")
    // Graceful stop keeps the run going until the poll lands the partial — it
    // must NOT discard/cancel/abort or revert the node.
    expect(cancelJob).not.toHaveBeenCalled()
    expect(abortNodeRun).not.toHaveBeenCalled()
    expect(updateNodeData).not.toHaveBeenCalled()
  })

  it("does NOT offer 'Stop & keep' for a non-segmented node type (generate-image)", () => {
    renderRunning("job-old", "generate-image")
    expect(screen.queryByText(/stop & keep/i)).not.toBeInTheDocument()
    // Discard is still there for every node.
    expect(screen.getByText("Discard")).toBeInTheDocument()
  })

  it("hides 'Stop & keep' when there is no current job id to stop", () => {
    // Build the node directly — passing `undefined` to renderRunning would
    // trigger its "job-old" default (JS default-param semantics).
    storeNode = { id: "node-1", type: "generate-video-pro", data: { executionStatus: "running", currentJobId: undefined } }
    render(<RunNodeButton nodeId="node-1" credits={0} isRunning onRun={onRun} />)
    expect(screen.queryByText(/stop & keep/i)).not.toBeInTheDocument()
  })
})
