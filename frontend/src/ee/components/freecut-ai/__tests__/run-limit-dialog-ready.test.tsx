import { describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen } from "@testing-library/react"

/**
 * Allow drawn working is not Allow working: only the start of a ready period
 * (the presses' own timer, and no restart since) makes it work. Here the wait is
 * drawn as run out while no ready period ever started, as a render made from
 * state older than the latest restart would draw it.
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
  runId: "run_0f8fad5b-d9cb-469f-a165-70867728950e",
  quote: {
    quoteId: "q_7c9e6679-7425-40de-944b-e07fc1f90ae7",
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

describe("the dialog's Allow", () => {
  it("never takes Allow drawn working for Allow working: a render never makes it work", async () => {
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true)
    const onAllow = vi.fn(async () => null)
    const view = render(<RunLimitDialog run={RUN} port={createRunPort({ clock: browserClock })} onAllow={onAllow} onDecline={() => {}} />)
    const allow = screen.getByRole("button", { name: "Allow" })
    expect(allow).toHaveAttribute("aria-disabled", "false")
    view.rerender(<RunLimitDialog run={RUN} port={createRunPort({ clock: browserClock })} onAllow={onAllow} onDecline={() => {}} />)
    await act(async () => {
      fireEvent.click(allow, { detail: 0 })
    })
    expect(onAllow).not.toHaveBeenCalled()
    focus.mockRestore()
  })
})
