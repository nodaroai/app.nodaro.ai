import { describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"

/**
 * The panel knows whether the person is at work in it from its own start, before
 * any app asks: a dialog an app opens while they work in the panel begins to work
 * with no more input from them. Alone in its file: the panel's window is watched
 * from the first ask, so nothing else may have asked first.
 */
vi.mock("@/ee/components/freecut-ai/agent/event-trust", () => ({ isTrustedEvent: () => true }))

vi.mock("@/ee/lib/freecut-ai/editor-link", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ee/lib/freecut-ai/editor-link")>()),
  createEditorLink: () => ({
    getTimeline: vi.fn(async () => ({
      fps: 30,
      durationInFrames: 1800,
      width: 1920,
      height: 1080,
      items: [{ id: "v0", type: "video", trackId: "t0", from: 0, durationInFrames: 1800, mediaId: "media-0", transform: { x: 0, y: 0, width: 1920, height: 1080 } }],
      media: [{ id: "media-0", fileName: "take.mp4", duration: 60, width: 1920, height: 1080 }],
    })),
    applyOps: vi.fn(async () => ({ ok: true, recorded: true })),
    undoEdit: vi.fn(),
    importFile: vi.fn(),
    playback: vi.fn(),
    compare: vi.fn(),
    openSequence: vi.fn(),
    presence: vi.fn(),
    dispose: vi.fn(),
  }),
}))

vi.mock("@/hooks/use-model-credit-cost", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/use-model-credit-cost")>()),
  fetchModelCredits: vi.fn(async (id: string) => (id === "wan-videoedit" ? 352 : 660)),
}))

vi.mock("@/ee/components/freecut-ai/panel/use-edit-prices", () => ({
  useEditPrices: () => ({ read: 1, listen: 22, choose: 2, pack: 50, steps: { music: 33 }, readEstimate: false }),
}))

import AiEditPanel from "../ai-edit-panel"
import { createRunPort, type RunServer } from "@/ee/lib/freecut-ai/agent/run-port"
import { browserClock } from "@/ee/lib/freecut-ai/agent/agent-stream"

const VIDEO = { url: "https://cdn.example.com/take.mp4", name: "take.mp4" }
const ALL = ["edit-ops", "timeline-read", "playback", "presence", "edit-ops-2", "presence-targets", "compare"]
const RUN = "run_0f8fad5b-d9cb-469f-a165-70867728950e"

describe("the panel's knowing the person is at work in it", () => {
  it("begins at its start: a dialog an app opens after their press in the panel begins to work with no more input", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    const port = createRunPort({ clock: browserClock })
    const server: RunServer = {
      clientName: "Example Desktop",
      report: vi.fn(async () => ({ ok: true as const, value: null })),
      limit: vi.fn(async () => ({ ok: true as const, value: { limit: { set: true, credits: 60, spent: 55, left: 5 }, starting: true } })),
      lowerLimit: vi.fn(async () => ({ ok: true as const, value: { limit: { set: false, credits: 0, spent: 0, left: 0 } } })),
      heldRun: vi.fn(async () => ({ ok: true as const, value: { interrupted: null } })),
      personRun: vi.fn(async () => ({ ok: true as const, value: null })),
      jobHeaders: (runId) => ({ "X-Editor-Panel": "secret", "X-Editor-Run": `eas_1/${runId}` }),
    }
    port.setServer(server)
    port.setOffered("on")
    render(<AiEditPanel editorWindow={() => window} editorOrigin="https://editor.example" videos={[VIDEO]} openedVideoUrl={VIDEO.url} matchByName capabilities={ALL} onClose={() => {}} runPort={port} />)
    await waitFor(() => expect(port.controls()).not.toBeNull())
    // The person presses in the panel; no app has asked anything yet.
    fireEvent.pointerDown(document.body, { pointerId: 9 })
    fireEvent.pointerUp(document.body, { pointerId: 9 })
    const plan = { steps: ["pauses"] }
    const answer = await port.controls()!.quote(plan as never, null)
    if (!answer.ok) throw new Error(answer.code)
    await port.controls()!.start({
      runId: RUN,
      quote: {
        quoteId: "q_7c9e6679-7425-40de-944b-e07fc1f90ae7",
        plan: plan as never,
        asked: null,
        video: answer.value.video,
        willDo: answer.value.willDo,
        cannot: answer.value.cannot,
        alreadyDone: answer.value.alreadyDone,
        parts: answer.value.parts.map((p) => ({ ...p, credits: 30, estimate: false })),
        total: 30 * answer.value.parts.length,
        estimate: false,
      },
      awaitingPerson: true,
      limit: { set: true, credits: 10, spent: 5, left: 5 },
    })
    const allow = await screen.findByRole("button", { name: "Allow" })
    await waitFor(() => expect(allow).toHaveAttribute("aria-disabled", "false"), { timeout: 2_000 })
  })
})
