import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"

/**
 * The dialog asking the person to let an app save finished videos to their
 * Media: the same hardened Allow as a run's spending limit (nothing before the
 * wait), the app named as text, a failed Allow leaving the question open, and
 * Not now declining.
 */
/** jsdom's events are never trusted; the dialog asks this whether the browser made an input. */
vi.mock("@/ee/components/freecut-ai/agent/event-trust", () => ({ isTrustedEvent: () => true }))

import { ExportAllowDialog, useExportAllowDialog } from "../agent/export-allow-dialog"
import { ALLOW_DELAY_MS } from "../agent/agent-allow-dialog"
import { NODARO_AGENT_EXPORT } from "@/ee/lib/freecut-ai/agent/agent-protocol"
import type { ExportFlow } from "@/ee/lib/freecut-ai/agent/export-flow"
import { exportFlowHarness } from "@/ee/lib/freecut-ai/agent/__tests__/export-harness"
import { panelPresence } from "../agent/panel-presence"
import { createRunPort, type RunPort } from "@/ee/lib/freecut-ai/agent/run-port"
import { browserClock } from "@/ee/lib/freecut-ai/agent/agent-stream"

const EXP = "exp_0f8fad5b-d9cb-469f-a165-70867728950e"
type Answer = "taken" | "failed" | "gone"

function open({ clientName = "Example Desktop", onAllow = vi.fn(async (): Promise<Answer> => "taken"), onDecline = vi.fn() } = {}) {
  render(<ExportAllowDialog waiting={{ exportId: EXP, clientName }} port={createRunPort({ clock: browserClock })} onAllow={onAllow} onDecline={onDecline} />)
  return { onAllow, onDecline, allow: screen.getByRole("button", { name: "Allow" }), notNow: screen.getByRole("button", { name: "Not now" }) }
}

const personInPanel = () => {
  fireEvent.pointerDown(document.body, { pointerId: 9 })
  fireEvent.pointerUp(document.body, { pointerId: 9 })
}
const pointerClick = (el: HTMLElement) => {
  fireEvent.pointerDown(el, { pointerId: 1 })
  fireEvent.pointerUp(el, { pointerId: 1 })
  fireEvent.click(el, { detail: 1 })
}
const steadied = (allow: HTMLElement) => waitFor(() => expect(allow).toHaveAttribute("aria-disabled", "false"), { timeout: 2_000 })

beforeEach(() => {
  panelPresence()
  fireEvent.blur(window)
  vi.spyOn(document, "hasFocus").mockReturnValue(true)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("the export Allow dialog", () => {
  it("names the app as text, and says what an export does", () => {
    open({ clientName: "Example\u202eDesktop" })
    const heading = screen.getByRole("heading")
    expect(heading).toHaveTextContent("asks to save finished videos to your Media in this session")
    expect(heading.querySelector("bdi")?.textContent).toBe("Example\u202eDesktop")
    expect(screen.getByText(/add an “Exported” version to History/)).toBeInTheDocument()
  })

  it("says an outside app asks when the app's name cannot be shown", () => {
    open({ clientName: "" })
    expect(screen.getByRole("heading")).toHaveTextContent("An outside app asks to save finished videos to your Media in this session")
  })

  it("does nothing on Allow until it has been on screen, with the person in the panel, for the whole wait", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] })
    try {
      personInPanel()
      const { allow, onAllow } = open()
      const pass = (ms: number) =>
        act(() => {
          vi.advanceTimersByTime(ms)
        })
      expect(ALLOW_DELAY_MS).toBeGreaterThanOrEqual(500)
      await pass(ALLOW_DELAY_MS - 50)
      expect(allow).toHaveAttribute("aria-disabled", "true")
      await act(async () => pointerClick(allow))
      expect(onAllow).not.toHaveBeenCalled()
      // That press started the wait over: a whole wait from it, then Allow works.
      await pass(ALLOW_DELAY_MS - 50)
      expect(allow).toHaveAttribute("aria-disabled", "true")
      await pass(60)
      expect(allow).toHaveAttribute("aria-disabled", "false")
      await act(async () => pointerClick(allow))
      expect(onAllow).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it("keeps the question open with a note when the Allow was not taken", async () => {
    personInPanel()
    const onAllow = vi.fn(async (): Promise<Answer> => "failed")
    const { allow, onDecline, notNow } = open({ onAllow })
    await steadied(allow)
    await act(async () => pointerClick(allow))
    expect(await screen.findByText("Exports could not be allowed. Try again.")).toBeInTheDocument()
    // Open again: Not now still answers it.
    fireEvent.click(notNow)
    expect(onDecline).toHaveBeenCalledTimes(1)
  })

  it("declines on Not now, once", () => {
    const { notNow, onDecline } = open()
    fireEvent.click(notNow)
    fireEvent.click(notNow)
    expect(onDecline).toHaveBeenCalledTimes(1)
  })
})

function Mounted({ flow, port }: { readonly flow: ExportFlow; readonly port: RunPort }) {
  return <>{useExportAllowDialog(flow, port)}</>
}

describe("the dialog the page mounts for an export waiting for the person", () => {
  const START = { exportId: EXP, expectRevision: 2, size: "720" as const, quality: "high" as const, awaitingPerson: true }

  it("shows while the export waits; Not now reports it declined and closes it; the agent's cancel closes it", async () => {
    const s = exportFlowHarness()
    render(<Mounted flow={s.flow} port={s.runs} />)
    expect(screen.queryByRole("dialog")).toBeNull()
    await act(async () => {
      await s.flow.start(START, 8_000)
    })
    fireEvent.click(screen.getByRole("button", { name: "Not now" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(s.reports).toEqual([{ seq: 1, state: "declined", by: "person" }]))
    await act(async () => {
      await s.flow.start(START, 8_000)
    })
    expect(screen.getByRole("dialog")).toBeInTheDocument()
    act(() => {
      s.flow.cancel(EXP)
    })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(s.posted).toEqual([])
  })

  it("Allow, once it works, posts the allow route and then tells the page", async () => {
    const s = exportFlowHarness()
    personInPanel()
    render(<Mounted flow={s.flow} port={s.runs} />)
    await act(async () => {
      await s.flow.start(START, 8_000)
    })
    const allow = screen.getByRole("button", { name: "Allow" })
    await steadied(allow)
    await act(async () => pointerClick(allow))
    expect(s.server.allow).toHaveBeenCalledWith(EXP)
    await waitFor(() => expect(s.posted.map((p) => p.type)).toEqual([NODARO_AGENT_EXPORT]))
    expect(screen.queryByRole("dialog")).toBeNull()
  })
})
