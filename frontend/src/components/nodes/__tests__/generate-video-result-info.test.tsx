import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import type { WorkflowState } from "@/hooks/use-workflow-store"
import type { GenerateVideoNodeData } from "@/types/nodes"

const { workflowStore } = await vi.hoisted(() => import("@/test-utils/typed-mocks"))

// ---------------------------------------------------------------------------
// Mocks — declared before the component import
// ---------------------------------------------------------------------------

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const updateNodeData = vi.fn<WorkflowState["updateNodeData"]>()
vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: workflowStore({
    // A getter: the factory runs before this file's own declarations.
    get updateNodeData() {
      return updateNodeData
    },
  }),
}))

// Stub the React-Query fetch so the pill renders the job's recorded settings
// without a network call / QueryClientProvider. The pure patch-builder keeps
// its real implementation (tested in use-result-generation-settings.test.ts).
const DEFAULT_SETTINGS = {
  provider: "kling-3.0",
  aspectRatio: "16:9",
  resolution: "1080p",
  duration: 5,
  generateAudio: true,
  prompt: "a fox",
  finalPrompt: "a fox, cinematic",
  negativePrompt: "blurry",
}
// Mutable so individual tests can vary what the "job" recorded. The mock factory
// reads it at call time (render), so reassigning before render takes effect.
// Undefined: the job is loading, or cannot be read.
let mockSettings: Record<string, unknown> | undefined = { ...DEFAULT_SETTINGS }
beforeEach(() => {
  mockSettings = { ...DEFAULT_SETTINGS }
})
vi.mock("@/hooks/use-result-generation-settings", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/hooks/use-result-generation-settings")>()
  return {
    ...actual,
    useResultGenerationSettings: () => ({ data: mockSettings, isLoading: false }),
  }
})

import {
  GenerateVideoResultInfo,
  videoModelLabelFor,
} from "../generate-video-result-info"
import { selectSettings } from "@/hooks/use-result-generation-settings"

// ---------------------------------------------------------------------------
// videoModelLabelFor — robust label lookup across the i2v ∪ t2v union
// ---------------------------------------------------------------------------

describe("videoModelLabelFor", () => {
  it("resolves a normal provider id to its label", () => {
    expect(videoModelLabelFor("kling-3.0")).toBe("Kling 3.0")
  })

  it("resolves a collapsed t2v twin id (not in VIDEO_GEN_MODELS) via the union", () => {
    // "grok" is the t2v split-id that is collapsed out of the picker list, but
    // a job may still have recorded it — it must resolve to a human label.
    expect(videoModelLabelFor("grok")).toBe("Grok Imagine 1")
  })

  it("falls back to the raw id for an unknown provider", () => {
    expect(videoModelLabelFor("totally-unknown")).toBe("totally-unknown")
  })
})

// ---------------------------------------------------------------------------
// GenerateVideoResultInfo — pill + apply dialog
// ---------------------------------------------------------------------------

describe("GenerateVideoResultInfo", () => {
  // The node's own data is only the fallback; the job's recorded settings win.
  const nodeData: GenerateVideoNodeData = {
    label: "Generate Video",
    provider: "kling-3.0",
    // required by GenerateVideoNodeData (inherited from ImageToVideoData), absent from this test's node: the node's defaultData values
    duration: 4,
    fieldMappings: {},
  }

  function renderPill(data: GenerateVideoNodeData = nodeData) {
    return render(
      <GenerateVideoResultInfo
        nodeId="gv-1"
        result={{ jobId: "job-1", url: "https://x/v.mp4", timestamp: "2026-08-03T00:00:00.000Z" }}
        data={data}
      />,
    )
  }

  it("shows a summary pill: model · aspect · resolution · duration", () => {
    renderPill()
    expect(
      screen.getByText("Kling 3.0 · 16:9 · 1080p · 5s"),
    ).toBeInTheDocument()
  })

  it("shows a Kling 3.0 clip at the size it rendered, whatever resolution was recorded beside its mode", () => {
    mockSettings = { ...DEFAULT_SETTINGS, resolution: "1080P", kling3Size: "4K" }
    renderPill()
    expect(screen.getByText("Kling 3.0 · 16:9 · 4K · 5s")).toBeInTheDocument()
  })

  /** What the pill reads off the job of a run with these settings. */
  const ranWith = (input: Record<string, unknown>) =>
    ({ ...selectSettings({ id: "job-1", status: "completed", progress: 100, created_at: "", input_data: input }) })
  /** The node after a Kling 3.0 size was picked on it: the controls keep the resolution in step with the mode. */
  const nowAt720 = { ...nodeData, mode: "std", resolution: "720P" }

  it.each([
    ["Kling 3.0, untouched", { provider: "kling-3.0", aspectRatio: "16:9", duration: 5 }, "Kling 3.0 · 16:9 · 1080P · 5s"],
    ["Kling 2.6, which has no size to choose", { provider: "kling", aspectRatio: "16:9", duration: 5 }, "Kling · 16:9 · 5s"],
  ])("a size picked after the run is not the result's: %s", (_name, input, summary) => {
    mockSettings = ranWith(input)
    renderPill(nowAt720)
    expect(screen.getByText(summary)).toBeInTheDocument()
  })

  it("while the job cannot be read, shows the size the node's next run renders: Kling 3.0's mode before its resolution", () => {
    mockSettings = undefined
    const { unmount } = renderPill({ ...nodeData, mode: "4K", resolution: "1080P" })
    expect(screen.getByText("Kling 3.0 · 4K · 4s")).toBeInTheDocument()
    unmount()
    renderPill({ ...nodeData, provider: "seedance-2-fast", resolution: "720p" })
    expect(screen.getByText(/ · 720p · 4s$/)).toBeInTheDocument()
  })

  it.each([
    ["Kling 2.6 is silent unless its own sound is on", { provider: "kling", generateAudio: true }, "Audio off"],
    ["Kling 3.0 has sound unless its own sound is off", { provider: "kling-3.0", generateAudio: false }, "Audio on"],
    ["another model reads `sound` first", { provider: "seedance-2-fast", sound: false, generateAudio: true }, "Audio off"],
    ["and `generateAudio` when it has no other", { provider: "seedance-2-fast", generateAudio: true }, "Audio on"],
  ])("says whether the clip has sound by the setting its run reads: %s", (_name, input, label) => {
    mockSettings = ranWith(input)
    renderPill()
    expect(screen.getByLabelText(label)).toBeInTheDocument()
  })

  it("opens a dialog with the settings rows (incl. Duration + Audio) and two apply buttons", () => {
    renderPill()
    fireEvent.click(
      screen.getByRole("button", { name: /Settings used for this output/i }),
    )
    expect(screen.getByText("Duration")).toBeInTheDocument()
    expect(screen.getByText("Audio")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Configuration \+ Prompt/i }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Configuration only/i }),
    ).toBeInTheDocument()
  })

  it("hides the Audio row when the job didn't record generateAudio (no audio lever)", () => {
    // A provider with no audio lever records no generateAudio. The pill must NOT
    // invent an on/off from the node's current config (would be misleading).
    mockSettings = { ...DEFAULT_SETTINGS, generateAudio: undefined }
    renderPill()
    fireEvent.click(
      screen.getByRole("button", { name: /Settings used for this output/i }),
    )
    expect(screen.queryByText("Audio")).toBeNull()
    // The other rows still render.
    expect(screen.getByText("Duration")).toBeInTheDocument()
  })

  it("applies the video config (provider/duration/generateAudio) to the node", () => {
    renderPill()
    fireEvent.click(
      screen.getByRole("button", { name: /Settings used for this output/i }),
    )
    fireEvent.click(screen.getByRole("button", { name: /Configuration only/i }))
    expect(updateNodeData).toHaveBeenCalledWith(
      "gv-1",
      expect.objectContaining({
        provider: "kling-3.0",
        duration: 5,
        generateAudio: true,
      }),
    )
  })
})
