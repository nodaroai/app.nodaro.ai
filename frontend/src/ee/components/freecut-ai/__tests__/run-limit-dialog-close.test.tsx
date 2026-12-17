import { describe, expect, it, vi } from "vitest"
import { render } from "@testing-library/react"

/**
 * A dialog that opens modal holds its scroll for a moment (a browser can scroll it as it focuses it). Closing it
 * while that hold runs ends the hold with it: its timer and its listeners on the window never outlive the dialog.
 */
vi.mock("@/ee/components/freecut-ai/agent/event-trust", () => ({ isTrustedEvent: () => true }))
vi.mock("../agent/allow-press", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../agent/allow-press")>()),
  useAllowPress: () => ({ steady: true, restart: () => {}, visible: () => true }),
}))

import { RunLimitDialog, type WaitingRun } from "../agent/run-limit-dialog"
import { createRunPort } from "@/ee/lib/freecut-ai/agent/run-port"
import { browserClock } from "@/ee/lib/freecut-ai/agent/agent-stream"

const RUN: WaitingRun = {
  runId: "run_5d1f3c0e-8b2a-4f6d-9c7e-1a2b3c4d5e6f",
  quote: {
    quoteId: "q_2b7e1516-28ae-4d2a-a6f7-15887309cf4f",
    plan: { steps: ["pauses"] } as never,
    asked: null,
    video: null,
    parts: [],
    willDo: [{ step: "pauses" }],
    cannot: [],
    alreadyDone: [],
    total: 30,
    estimate: false,
  },
  limit: { set: true, credits: 10, spent: 5, left: 5 },
  clientName: "Example Desktop",
  start: () => {},
}

describe("the dialog closing", () => {
  it("ends the scroll hold it opened with: the hold's window listeners go as the dialog does", () => {
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true)
    const added = vi.spyOn(window, "addEventListener")
    const view = render(
      <RunLimitDialog run={RUN} port={createRunPort({ clock: browserClock })} onAllow={async () => null} onDecline={() => {}} />,
    )
    // Opened modal: the hold yields to the person's own focus moves.
    expect(added).toHaveBeenCalledWith("focusin", expect.any(Function), true)
    const removed = vi.spyOn(window, "removeEventListener")
    view.unmount()
    expect(removed).toHaveBeenCalledWith("focusin", expect.any(Function), true)
    added.mockRestore()
    removed.mockRestore()
    focus.mockRestore()
  })
})
