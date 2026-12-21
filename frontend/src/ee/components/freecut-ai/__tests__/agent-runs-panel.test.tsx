import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react"

/**
 * The panel's side of an agent's Edit with AI run, through its run port: the
 * quote, the start (at once, or after the person's Allow), the run attributed
 * to the app that asked, its question, the agent's stop, and runs turned off.
 */
/** jsdom's events are never trusted; the dialog asks this whether the browser made a click. */
const trust = vi.hoisted(() => ({ untrusted: false }))
vi.mock("@/ee/components/freecut-ai/agent/event-trust", () => ({ isTrustedEvent: () => !trust.untrusted }))

const run = vi.hoisted(() => ({
  calls: [] as Array<Record<string, unknown>>,
  question: false,
  hold: false,
  release: null as null | (() => void),
}))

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
  // The two prices a changed shot can be held under, as the server's price list answers them.
  fetchModelCredits: vi.fn(async (id: string) => (id === "wan-videoedit" ? 352 : 660)),
}))

vi.mock("@/ee/components/freecut-ai/panel/use-edit-prices", () => ({
  useEditPrices: () => ({ read: 1, listen: 22, choose: 2, pack: 50, steps: { music: 33 }, readEstimate: false }),
}))

vi.mock("@/ee/lib/freecut-ai/run-ai-edit", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/ee/lib/freecut-ai/run-ai-edit")>()
  const { EMPTY_SUMMARY } = await import("@/ee/lib/freecut-ai/run/types")
  return {
    ...real,
    runAiEdit: vi.fn(async (opts: Parameters<typeof real.runAiEdit>[0]) => {
      run.calls.push({ ...opts })
      const plan = opts.plan ?? { steps: ["pauses"], params: { musicStyle: null, picture: null, look: "warm", clips: 2, layout: "stacked" }, reply: null, cannot: [] }
      opts.onEvent({ type: "phase", phase: "reading" })
      opts.onEvent({ type: "plan", plan })
      if (run.question) {
        const less = { ...plan, steps: plan.steps.filter((s) => s !== "music"), cannot: ["Music"] }
        if (!(await opts.confirmPartial?.(less, { listen: false, steps: [] }))) throw new real.RunDeclined(less)
      }
      opts.onEvent({ type: "phase", phase: "working" })
      opts.jobs?.onJob?.("0f8fad5b-d9cb-469f-a165-70867728950e")
      if (run.hold) {
        await new Promise<void>((resolve, reject) => {
          run.release = resolve
          opts.signal.addEventListener("abort", () => reject(new real.RunStopped()))
        })
      }
      opts.onEvent({ type: "step", step: "pauses", state: "done", key: "freecutAi.summaryPauses", vars: { n: 3 }, progress: 1 })
      const summary = { ...EMPTY_SUMMARY, fromSeconds: 60, toSeconds: 55, pausesCut: 3 }
      opts.onEvent({ type: "done", summary })
      return summary
    }),
  }
})

import AiEditPanel from "../ai-edit-panel"
import { createRunPort, type RunPort, type RunServer, type ServerQuote } from "@/ee/lib/freecut-ai/agent/run-port"
import { browserClock } from "@/ee/lib/freecut-ai/agent/agent-stream"
import { waitingDialogOf } from "@/ee/components/freecut-ai/panel/use-agent-runs"
import { toast } from "sonner"
import type { WaitingRun } from "@/ee/components/freecut-ai/agent/run-limit-dialog"

const VIDEO = { url: "https://cdn.example.com/take.mp4", name: "take.mp4" }
const ALL = ["edit-ops", "timeline-read", "playback", "presence", "edit-ops-2", "presence-targets", "compare"]
const RUN = "run_0f8fad5b-d9cb-469f-a165-70867728950e"
const LIMIT = { set: false, credits: 0, spent: 0, left: 0 }

function setup() {
  const port = createRunPort({ clock: browserClock })
  const server: RunServer = {
    clientName: "Example Desktop",
    report: vi.fn(async (_runId: string, body: { state: string }) => ({ ok: true as const, value: ["done", "stopped", "failed", "declined"].includes(body.state) ? { limit: { set: true, credits: 60, spent: 20, left: 40 } } : null })),
    limit: vi.fn(async () => ({ ok: true as const, value: { limit: { set: true, credits: 60, spent: 55, left: 5 }, starting: true } })),
    lowerLimit: vi.fn(async (credits: number | null) => ({
      ok: true as const,
      value: { limit: credits === null ? { set: false, credits: 0, spent: 60, left: 0 } : { set: true, credits, spent: 60, left: Math.max(0, credits - 60) } },
    })),
    heldRun: vi.fn(async () => ({ ok: true as const, value: { interrupted: null } })),
    personRun: vi.fn(async () => ({ ok: true as const, value: null })),
    jobHeaders: (runId) => ({ "X-Editor-Panel": "secret", "X-Editor-Run": `eas_1/${runId}` }),
  }
  port.setServer(server)
  port.setOffered("on")
  render(<AiEditPanel editorWindow={() => window} editorOrigin="https://editor.example" videos={[VIDEO]} openedVideoUrl={VIDEO.url} matchByName capabilities={ALL} onClose={() => {}} runPort={port} />)
  return { port, server }
}

/** The server's quote of a plan the panel quoted: each part as the tab said it, at a price. */
async function quoted(port: RunPort, plan: { steps: string[] } = { steps: ["pauses", "music"] }): Promise<ServerQuote> {
  const answer = await port.controls()!.quote(plan as never, null)
  if (!answer.ok) throw new Error(answer.code)
  return {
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
  }
}

/** The person presses something in the panel (before any dialog opens): they are at work in it. */
function personInPanel() {
  fireEvent.pointerDown(document.body, { pointerId: 9 })
  fireEvent.pointerUp(document.body, { pointerId: 9 })
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(run, { calls: [], question: false, hold: false, release: null })
  trust.untrusted = false
  // Each test starts with the person not yet at work in the panel (its window has not had the focus since).
  fireEvent.blur(window)
})
afterEach(() => vi.useRealTimers())

describe("an agent's Edit with AI run in the panel", () => {
  it("quotes the plan on the panel's video, by what each part needs", async () => {
    const { port } = setup()
    await waitFor(() => expect(port.controls()).not.toBeNull())
    const answer = await port.controls()!.quote({ steps: ["pauses", "music"] }, null)
    expect(answer).toMatchObject({ ok: true, value: { video: { mediaId: "media-0", name: "take.mp4", seconds: 60 }, parts: [{ part: "listen" }, { part: "music" }] } })
  })

  it("refuses a video it has no file for", async () => {
    const { port } = setup()
    await waitFor(() => expect(port.controls()).not.toBeNull())
    expect(await port.controls()!.quote({ steps: ["pauses"] }, "media-9")).toMatchObject({ ok: false, code: "video_not_listed" })
  })

  it("starts a run the limit covers at once: the plan as given, attributed to the app, reported as it goes", async () => {
    const { port, server } = setup()
    await waitFor(() => expect(port.controls()).not.toBeNull())
    const quote = await quoted(port)
    const started = await port.controls()!.start({ runId: RUN, quote, awaitingPerson: false, limit: LIMIT })
    expect(started).toEqual({ ok: true, value: { state: "starting" } })
    await screen.findByText("Done")
    const call = run.calls[0]!
    expect(call).toMatchObject({ mediaId: "media-0", quoted: ["pauses", "music"], plan: { steps: ["pauses", "music"] } })
    expect((call.jobs as { headers: () => unknown }).headers()).toEqual({ "X-Editor-Panel": "secret", "X-Editor-Run": `eas_1/${RUN}` })
    await waitFor(() => expect(vi.mocked(server.report).mock.calls.at(-1)?.[1]).toMatchObject({ state: "done", jobIds: ["0f8fad5b-d9cb-469f-a165-70867728950e"] }))
  })

  it("shows who asked while the run goes, and the person's Stop stops it", async () => {
    run.hold = true
    const { port, server } = setup()
    await waitFor(() => expect(port.controls()).not.toBeNull())
    await port.controls()!.start({ runId: RUN, quote: await quoted(port), awaitingPerson: false, limit: LIMIT })
    expect(await screen.findByText(/Asked by/)).toHaveTextContent("Asked by Example Desktop")
    fireEvent.click(screen.getByRole("button", { name: /Stop/ }))
    await waitFor(() => expect(vi.mocked(server.report).mock.calls.at(-1)?.[1]).toMatchObject({ state: "stopped" }))
  })

  it("refuses a start while the person's own run is going", async () => {
    run.hold = true
    const { port } = setup()
    await waitFor(() => expect(port.controls()).not.toBeNull())
    await port.controls()!.start({ runId: RUN, quote: await quoted(port), awaitingPerson: false, limit: LIMIT })
    const again = await port.controls()!.start({ runId: "run_7c9e6679-7425-40de-944b-e07fc1f90ae7", quote: await quoted(port), awaitingPerson: false, limit: LIMIT })
    expect(again).toMatchObject({ ok: false, code: "run_busy", details: { runId: RUN } })
  })

  it("refuses an agent's start while an agent export is held in the tab, and starts it once none is", async () => {
    const { port } = setup()
    await waitFor(() => expect(port.controls()).not.toBeNull())
    const exportId = "exp_0f8fad5b-d9cb-469f-a165-70867728950e"
    let held: string | null = exportId
    port.setExportHeld(() => held)
    const quote = await quoted(port)
    expect(await port.controls()!.start({ runId: RUN, quote, awaitingPerson: false, limit: LIMIT })).toMatchObject({ ok: false, code: "export_busy", details: { exportId } })
    expect(run.calls).toHaveLength(0)
    held = null
    expect(await port.controls()!.start({ runId: RUN, quote, awaitingPerson: false, limit: LIMIT })).toEqual({ ok: true, value: { state: "starting" } })
  })

  it("tells an export whether the person's own run is going", async () => {
    run.hold = true
    const { port } = setup()
    await waitFor(() => expect(port.controls()).not.toBeNull())
    expect(port.controls()!.personBusy?.()).toBe(false)
    const [box] = screen.getAllByRole("textbox").filter((el) => el.tagName === "TEXTAREA")
    fireEvent.change(box!, { target: { value: "Cut the pauses" } })
    fireEvent.click(screen.getByRole("button", { name: /^(Edit the video|Make it)/ }))
    await screen.findByText(/Reading your request|Working/)
    expect(port.controls()!.personBusy?.()).toBe(true)
    run.release?.()
  })

  it("refuses a quote whose parts changed, with the new one", async () => {
    const { port } = setup()
    await waitFor(() => expect(port.controls()).not.toBeNull())
    const quote = await quoted(port)
    const changed = await port.controls()!.start({ runId: RUN, quote: { ...quote, parts: quote.parts.slice(1) }, awaitingPerson: false, limit: LIMIT })
    expect(changed).toMatchObject({ ok: false, code: "quote_changed", details: { quote: { parts: [{ part: "listen" }, { part: "music" }] } } })
    expect(run.calls).toHaveLength(0)
  })

  it("asks the person first when the limit does not cover it, and starts only on their Allow", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    const { port, server } = setup()
    await waitFor(() => expect(port.controls()).not.toBeNull())
    const answer = await port.controls()!.start({ runId: RUN, quote: await quoted(port), awaitingPerson: true, limit: { set: true, credits: 10, spent: 5, left: 5 } })
    expect(answer).toEqual({ ok: true, value: { state: "awaiting_person" } })
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent("Example Desktop asks to run Edit with AI on your video")
    // The focus is on the dialog itself, never on Not now or Allow: a stray Space or Enter presses nothing.
    expect(dialog.firstElementChild).toHaveFocus()
    const allow = screen.getByRole("button", { name: "Allow" })
    expect(allow).toHaveAttribute("aria-disabled", "true")
    fireEvent.click(allow)
    expect(server.limit).not.toHaveBeenCalled()
    expect(run.calls).toHaveLength(0)
    await waitFor(() => expect(allow).toHaveAttribute("aria-disabled", "false"), { timeout: 2_000 })
    // Enter never allows.
    fireEvent.keyDown(allow, { key: "Enter" })
    fireEvent.keyUp(allow, { key: "Enter" })
    expect(server.limit).not.toHaveBeenCalled()
    // Enter starts the wait over, as every key but Tab, a modifier alone and an armed Space does.
    expect(allow).toHaveAttribute("aria-disabled", "true")
    await waitFor(() => expect(allow).toHaveAttribute("aria-disabled", "false"), { timeout: 2_000 })
    await act(async () => {
      fireEvent.pointerDown(allow)
      fireEvent.pointerUp(allow)
      fireEvent.click(allow, { detail: 1 })
    })
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
    await screen.findByText("Done")
    expect(run.calls).toHaveLength(1)
  })

  it("declines on Not now, and closes without a limit when the agent stops the waiting run", async () => {
    const { port, server } = setup()
    await waitFor(() => expect(port.controls()).not.toBeNull())
    await port.controls()!.start({ runId: RUN, quote: await quoted(port), awaitingPerson: true, limit: LIMIT })
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }))
    await waitFor(() => expect(server.report).toHaveBeenCalledWith(RUN, expect.objectContaining({ seq: 1, state: "declined" })))
    expect(screen.queryByRole("dialog")).toBeNull()

    const other = "run_7c9e6679-7425-40de-944b-e07fc1f90ae7"
    await port.controls()!.start({ runId: other, quote: await quoted(port), awaitingPerson: true, limit: LIMIT })
    await screen.findByRole("dialog")
    act(() => {
      expect(port.controls()!.stop(other)).toEqual({ ok: true, value: null })
    })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(server.limit).not.toHaveBeenCalled()
  })

  it("its question is answered by whoever answers first", async () => {
    run.question = true
    const { port, server } = setup()
    await waitFor(() => expect(port.controls()).not.toBeNull())
    await port.controls()!.start({ runId: RUN, quote: await quoted(port), awaitingPerson: false, limit: LIMIT })
    await waitFor(() => expect(vi.mocked(server.report).mock.calls.some(([, body]) => body.state === "awaiting_answer")))
    act(() => {
      expect(port.controls()!.answer(RUN, "q1", true)).toEqual({ ok: true, value: null })
    })
    expect(port.controls()!.answer(RUN, "q1", false)).toMatchObject({ ok: false, code: "already_answered", details: { by: "agent" } })
    await screen.findByText("Done")
    await waitFor(() => expect(vi.mocked(server.report).mock.calls.some(([, body]) => body.answered?.by === "agent")).toBe(true))
  })

  it("where runs are turned off, stops the agent's run and posts nothing more for it", async () => {
    run.hold = true
    const { port, server } = setup()
    await waitFor(() => expect(port.controls()).not.toBeNull())
    await port.controls()!.start({ runId: RUN, quote: await quoted(port), awaitingPerson: false, limit: LIMIT })
    await screen.findByText(/Asked by/)
    const before = vi.mocked(server.report).mock.calls.length
    act(() => port.controls()!.stopAgentRuns())
    await waitFor(() => expect(screen.queryByText(/Asked by/)).toBeNull())
    await new Promise((resolve) => setTimeout(resolve, 1_200))
    expect(vi.mocked(server.report).mock.calls.length).toBe(before)
  })

  it("refuses a start whose steps differ from what was quoted, so what was approved is what runs", async () => {
    const { port } = setup()
    await waitFor(() => expect(port.controls()).not.toBeNull())
    const quote = await quoted(port)
    const changed = await port.controls()!.start({ runId: RUN, quote: { ...quote, willDo: quote.willDo.slice(1) }, awaitingPerson: false, limit: LIMIT })
    expect(changed).toMatchObject({ ok: false, code: "quote_changed" })
    expect(run.calls).toHaveLength(0)
  })

  it("after the run ends, says what is left of the session's limit, as the server answered its end", async () => {
    const { port } = setup()
    await waitFor(() => expect(port.controls()).not.toBeNull())
    await port.controls()!.start({ runId: RUN, quote: await quoted(port), awaitingPerson: false, limit: LIMIT })
    expect(await screen.findByText(/This app may spend up to 60 .* in this session/, undefined, { timeout: 4_000 })).toHaveTextContent(/40 .* left/)
  })
})

describe("a waiting run's dialog", () => {
  it("is a new dialog for another run: it starts not ready, with nothing armed", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    const { port } = setup()
    await waitFor(() => expect(port.controls()).not.toBeNull())
    const quote = await quoted(port)
    const runOf = (runId: string): WaitingRun => ({ runId, quote, limit: { set: true, credits: 10, spent: 5, left: 5 }, clientName: "Example Desktop", start: () => {} })
    const onAllow = vi.fn(async () => null)
    personInPanel()
    const view = render(waitingDialogOf(runOf(RUN), port, onAllow, () => {}))
    const allowOf = () => within(view.container).getByRole("button", { name: "Allow" })
    await waitFor(() => expect(allowOf()).toHaveAttribute("aria-disabled", "false"), { timeout: 2_000 })
    // Pressed on the first run's Allow, then another run takes its place in one commit.
    fireEvent.pointerDown(allowOf(), { pointerId: 1 })
    view.rerender(waitingDialogOf(runOf("run_7c9e6679-7425-40de-944b-e07fc1f90ae7"), port, onAllow, () => {}))
    expect(allowOf()).toHaveAttribute("aria-disabled", "true")
    await act(async () => {
      fireEvent.pointerUp(allowOf(), { pointerId: 1 })
      fireEvent.click(allowOf(), { detail: 1 })
    })
    expect(onAllow).not.toHaveBeenCalled()
  })
})

describe("the session's spending limit, shown in the panel", () => {
  const STANDING = { set: true, credits: 500, spent: 60, left: 440 }
  const line = () => screen.findByRole("group", { name: "Spending limit for this session" })

  it("is shown as the server told it (after a reload too), while a run goes as well, and not while none is set or runs are not known on", async () => {
    run.hold = true
    const { port } = setup()
    await waitFor(() => expect(port.controls()).not.toBeNull())
    expect(screen.queryByRole("group", { name: "Spending limit for this session" })).toBeNull()
    act(() => port.setLimit(STANDING))
    expect(await line()).toHaveTextContent("This app may spend up to 500")
    expect(await line()).toHaveTextContent(/440 .* left/)
    expect(screen.getByRole("button", { name: "Lower this session's spending limit" })).toBeEnabled()
    expect(screen.getByRole("button", { name: /^Clear this session's spending limit/ })).toBeEnabled()
    // While an app's run goes, it stays.
    await port.controls()!.start({ runId: RUN, quote: await quoted(port), awaitingPerson: false, limit: STANDING })
    await screen.findByText(/Asked by/)
    expect(await line()).toHaveTextContent("500")
    act(() => port.setLimit({ ...STANDING, set: false }))
    await waitFor(() => expect(screen.queryByRole("group", { name: "Spending limit for this session" })).toBeNull())
    act(() => port.setLimit(STANDING))
    await line()
    act(() => port.setOffered("off"))
    await waitFor(() => expect(screen.queryByRole("group", { name: "Spending limit for this session" })).toBeNull())
    run.release?.()
  })

  it("shows the limit as the start of an app's run left it (its total debited), without waiting for a heartbeat", async () => {
    run.hold = true
    const { port } = setup()
    await waitFor(() => expect(port.controls()).not.toBeNull())
    act(() => port.setLimit(STANDING))
    await line()
    await port.controls()!.start({ runId: RUN, quote: await quoted(port), awaitingPerson: false, limit: { set: true, credits: 500, spent: 120, left: 380 } })
    expect(await line()).toHaveTextContent(/380 .* left/)
    run.release?.()
  })

  it("refuses a start whose session the tab left while it checked the start: nothing starts, no limit or question is shown, and the panel stays free", async () => {
    run.hold = true
    const { port, server } = setup()
    await waitFor(() => expect(port.controls()).not.toBeNull())
    for (const awaitingPerson of [false, true]) {
      const quote = await quoted(port)
      // The session ends (or another takes the tab) while the start is worked out again.
      const started = port.controls()!.start({ runId: RUN, quote, awaitingPerson, limit: { set: true, credits: 500, spent: 120, left: 380 } })
      act(() => port.setServer({ ...server, clientName: "Another App" }))
      let answer: Awaited<typeof started> | null = null
      await act(async () => {
        answer = await started
      })
      expect(answer, `awaitingPerson ${awaitingPerson}`).toMatchObject({ ok: false, code: "tab_left_session", details: { runId: RUN } })
      expect(port.limit()).toBeNull()
      expect(screen.queryByRole("dialog")).toBeNull()
      expect(screen.queryByText(/Asked by/)).toBeNull()
      expect(run.calls).toHaveLength(0)
      expect(port.controls()!.held()).toBeNull()
      act(() => port.setServer(server))
      act(() => port.setOffered("on"))
    }
    // Nothing holds the panel: the next start, in the session the tab is in, starts.
    expect(await port.controls()!.start({ runId: RUN, quote: await quoted(port), awaitingPerson: false, limit: LIMIT })).toEqual({ ok: true, value: { state: "starting" } })
    run.release?.()
  })

  it("lowers it to a figure typed in the unit shown, never above it, and clears it", async () => {
    const { port, server } = setup()
    await waitFor(() => expect(port.controls()).not.toBeNull())
    act(() => port.setLimit(STANDING))
    await line()
    fireEvent.click(screen.getByRole("button", { name: "Lower this session's spending limit" }))
    const field = screen.getByLabelText(/New limit/)
    expect(field).toHaveFocus()
    const save = screen.getByRole("button", { name: "Set limit" })
    // Above the limit: refused here, nothing sent (only the Allow dialog raises it).
    fireEvent.change(field, { target: { value: "600" } })
    expect(field).toHaveAttribute("aria-invalid", "true")
    expect(await line()).toHaveTextContent(/below the current limit of 500/)
    expect(save).toBeDisabled()
    fireEvent.submit(field.closest("form")!)
    expect(server.lowerLimit).not.toHaveBeenCalled()
    fireEvent.change(field, { target: { value: "abc" } })
    expect(await line()).toHaveTextContent(/Type an amount from 0 to 500/)
    // Below what was spent is fine: nothing is then left.
    fireEvent.change(field, { target: { value: "30" } })
    expect(field).toHaveAttribute("aria-invalid", "false")
    await act(async () => {
      fireEvent.click(save)
    })
    expect(server.lowerLimit).toHaveBeenCalledWith(30)
    expect(await line()).toHaveTextContent("This app may spend up to 30")
    expect(await line()).toHaveTextContent(/0 .* left/)
    expect(screen.queryByLabelText(/New limit/)).toBeNull()
    expect(screen.getByRole("button", { name: "Lower this session's spending limit" })).toHaveFocus()
    // Cleared: every next run asks again, and no limit is shown.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Clear this session's spending limit/ }))
    })
    expect(server.lowerLimit).toHaveBeenLastCalledWith(null)
    await waitFor(() => expect(screen.queryByRole("group", { name: "Spending limit for this session" })).toBeNull())
  })

  it("says so when the server finds the figure no longer lower, and shows the limit as it stands", async () => {
    const { port, server } = setup()
    await waitFor(() => expect(port.controls()).not.toBeNull())
    act(() => port.setLimit(STANDING))
    await line()
    vi.mocked(server.lowerLimit).mockResolvedValueOnce({ ok: false, status: 409, code: "limit_not_lower", transient: false, details: { limit: { set: true, credits: 200, spent: 60, left: 140 } } } as never)
    fireEvent.click(screen.getByRole("button", { name: "Lower this session's spending limit" }))
    fireEvent.change(screen.getByLabelText(/New limit/), { target: { value: "300" } })
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Set limit" }))
    })
    expect(await line()).toHaveTextContent("This app may spend up to 200")
    expect(await line()).toHaveTextContent(/below the current limit of 200/)
    // Escape closes the field without changing anything.
    fireEvent.keyDown(screen.getByLabelText(/New limit/), { key: "Escape" })
    expect(screen.queryByLabelText(/New limit/)).toBeNull()
  })
})

describe("the dialog asking the person to allow a limit", () => {
  const open = async (plan?: { steps: string[]; musicStyle?: string; picture?: { instruction: string; what?: string } }) => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    const env = setup()
    await waitFor(() => expect(env.port.controls()).not.toBeNull())
    personInPanel()
    const quote = await quoted(env.port, plan)
    await env.port.controls()!.start({ runId: RUN, quote, awaitingPerson: true, limit: { set: true, credits: 10, spent: 5, left: 5 } })
    await screen.findByRole("dialog")
    return { ...env, allow: screen.getByRole("button", { name: "Allow" }) }
  }
  const steadied = (allow: HTMLElement) => waitFor(() => expect(allow).toHaveAttribute("aria-disabled", "false"), { timeout: 2_000 })

  it("starts its wait over on a press anywhere else, a layout change, and a changed amount", async () => {
    const { allow, port } = await open()
    await steadied(allow)
    fireEvent.pointerDown(screen.getByRole("button", { name: "Not now" }))
    expect(allow).toHaveAttribute("aria-disabled", "true")
    await steadied(allow)
    act(() => port.layoutChanged())
    expect(allow).toHaveAttribute("aria-disabled", "true")
    await steadied(allow)
    fireEvent.click(screen.getAllByRole("radio")[1]!)
    expect(allow).toHaveAttribute("aria-disabled", "true")
    await steadied(allow)
    // Its own press is the one meant.
    fireEvent.pointerDown(allow)
    expect(allow).toHaveAttribute("aria-disabled", "false")
  })

  it("starts its wait over on a press or key on Allow itself while Allow does not work yet, so pressing again and again never allows", async () => {
    const { allow, server } = await open()
    // Pressed where Allow is, every 0.3 s for 1.5 s: never half a second without a press, so it never works.
    for (let i = 0; i < 5; i++) {
      fireEvent.pointerDown(allow)
      fireEvent.click(allow)
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 300))
      })
      expect(allow, `press ${i + 1}`).toHaveAttribute("aria-disabled", "true")
    }
    expect(server.limit).not.toHaveBeenCalled()
    // A key on Allow, and a key that only moves the focus, start it over too while it does not work.
    fireEvent.keyDown(allow, { key: " " })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300))
    })
    fireEvent.keyDown(allow, { key: "Tab" })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300))
    })
    expect(allow).toHaveAttribute("aria-disabled", "true")
    // Half a second with nothing pressed: it works, and the press on it then is the one meant.
    await steadied(allow)
    await act(async () => {
      fireEvent.pointerDown(allow)
      fireEvent.click(allow)
    })
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
  })

  // A pointer's click carries its count (detail 1) and follows its pointer's press; a key's, a screen reader's or voice
  // control's carries none (detail 0).
  const pointerRelease = (el: HTMLElement, pointerId = 1) => {
    fireEvent.pointerUp(el, { pointerId })
    fireEvent.click(el, { detail: 1 })
  }
  const pointerClick = (el: HTMLElement, pointerId = 1) => {
    fireEvent.pointerDown(el, { pointerId })
    pointerRelease(el, pointerId)
  }
  const noPointerClick = (el: HTMLElement) => fireEvent.click(el, { detail: 0 })
  const spaceUp = (el: HTMLElement) => {
    fireEvent.keyUp(el, { key: " " })
    noPointerClick(el)
  }
  const tick = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  // The person's Tab from Not now to Allow (the dialog moves the focus on every Tab itself).
  const tabToAllow = (allow: HTMLElement) => {
    const notNow = screen.getByRole("button", { name: "Not now" })
    act(() => notNow.focus())
    fireEvent.keyDown(notNow, { key: "Tab" })
    expect(allow).toHaveFocus()
  }

  it("never allows on letting go of a press held from before Allow works, though Allow turned on during the hold", async () => {
    const { allow, port, server } = await open()
    // Pressed while Allow does not work yet, and held: Allow turns on under the held press.
    fireEvent.pointerDown(allow, { pointerId: 1 })
    await steadied(allow)
    await act(async () => pointerRelease(allow))
    expect(server.limit).not.toHaveBeenCalled()
    // Space held from before: its repeats once Allow works are not a press of their own, nor is letting it go.
    act(() => port.layoutChanged())
    expect(allow).toHaveAttribute("aria-disabled", "true")
    fireEvent.keyDown(allow, { key: " " })
    await steadied(allow)
    fireEvent.keyDown(allow, { key: " ", repeat: true })
    await act(async () => spaceUp(allow))
    expect(server.limit).not.toHaveBeenCalled()
    await tick()
    await steadied(allow)
    // A pointer's click with no press armed on Allow allows nothing either.
    await act(async () => fireEvent.click(allow, { detail: 1 }))
    expect(server.limit).not.toHaveBeenCalled()
    // A press begun now that Allow works is the one meant.
    await act(async () => pointerClick(allow))
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
  })

  it("never allows letting go of a press on Allow held from before, after a click elsewhere", async () => {
    const { allow, server } = await open()
    fireEvent.pointerDown(allow, { pointerId: 1 })
    await steadied(allow)
    // A click elsewhere while the press is held (a limit chosen by its arrow key: a click with no pointer).
    await act(async () => noPointerClick(screen.getAllByRole("radio")[1]!))
    await steadied(allow)
    await act(async () => pointerRelease(allow, 1))
    expect(server.limit).not.toHaveBeenCalled()
  })

  it("never allows while a pointer pressed before Allow worked is still down, even a fresh press on Allow; once it is let go, a fresh press allows", async () => {
    const { allow, server } = await open()
    const elsewhere = screen.getByRole("dialog")
    fireEvent.pointerDown(elsewhere, { pointerId: 2 })
    await steadied(allow)
    await act(async () => pointerClick(allow, 3))
    expect(server.limit).not.toHaveBeenCalled()
    await act(async () => noPointerClick(allow))
    expect(server.limit).not.toHaveBeenCalled()
    // Let go: the wait starts over on the next press elsewhere, so wait for Allow, then press it afresh.
    fireEvent.pointerUp(elsewhere, { pointerId: 2 })
    await steadied(allow)
    await act(async () => pointerClick(allow, 3))
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
  })

  it("never allows a click a page script made, of any kind", async () => {
    const { allow, server } = await open()
    trust.untrusted = true
    await steadied(allow)
    await act(async () => pointerClick(allow))
    await act(async () => noPointerClick(allow))
    await act(async () => {
      fireEvent.keyDown(allow, { key: " " })
      spaceUp(allow)
    })
    expect(server.limit).not.toHaveBeenCalled()
  })

  it("allows on Space once Allow works, with the focus come to Allow once it works", async () => {
    const { allow, server } = await open()
    await steadied(allow)
    tabToAllow(allow)
    await act(async () => {
      fireEvent.keyDown(allow, { key: " " })
      spaceUp(allow)
    })
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
  })

  it("allows on a Space pressed once Allow works and held before it is let go", async () => {
    const { allow, server } = await open()
    await steadied(allow)
    tabToAllow(allow)
    await act(async () => {
      fireEvent.keyDown(allow, { key: " " })
      fireEvent.keyDown(allow, { key: " ", repeat: true })
      fireEvent.keyDown(allow, { key: " ", repeat: true })
      spaceUp(allow)
    })
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
  })

  it("allows on a touch once Allow works", async () => {
    const { allow, server } = await open()
    await steadied(allow)
    await act(async () => {
      fireEvent.pointerDown(allow, { pointerType: "touch", pointerId: 1 })
      pointerRelease(allow)
    })
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
  })

  it("never allows a press begun while Allow worked but let go after the layout changed, nor one that was cancelled", async () => {
    const { allow, port, server } = await open()
    await steadied(allow)
    fireEvent.pointerDown(allow)
    act(() => port.layoutChanged())
    // Let go once Allow works again: the press began before the wait started over.
    await steadied(allow)
    await act(async () => pointerRelease(allow))
    expect(server.limit).not.toHaveBeenCalled()
    // A press the browser cancelled (a scroll, a gesture) is no press.
    fireEvent.pointerDown(allow)
    fireEvent.pointerCancel(allow)
    await act(async () => pointerRelease(allow))
    expect(server.limit).not.toHaveBeenCalled()
    // Nor one whose focus left Allow before it was let go.
    fireEvent.pointerDown(allow)
    fireEvent.blur(allow)
    await act(async () => pointerRelease(allow))
    expect(server.limit).not.toHaveBeenCalled()
    // Nor a Space pressed while Allow worked and let go after the wait started over.
    fireEvent.keyDown(allow, { key: " " })
    act(() => port.layoutChanged())
    await steadied(allow)
    await act(async () => spaceUp(allow))
    expect(server.limit).not.toHaveBeenCalled()
  })

  it("allows an activation with no pointer (a screen reader's or voice control's) once Allow works", async () => {
    const { allow, server } = await open()
    await steadied(allow)
    await act(async () => noPointerClick(allow))
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
  })

  // One browser's screen reader activates a button with mouse events on it and a click count of 1, and no pointer events.
  const mouseEventsClick = (el: HTMLElement) => {
    fireEvent.mouseDown(el, { detail: 1 })
    fireEvent.mouseUp(el, { detail: 1 })
    fireEvent.click(el, { detail: 1 })
  }

  it("allows a screen reader's activation sent as mouse events on Allow with no pointer events, once Allow works", async () => {
    const { allow, server } = await open()
    await steadied(allow)
    await act(async () => mouseEventsClick(allow))
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
  })

  it("never allows a person's press held from before the dialog opened and let go on Allow: no mousedown came while Allow worked", async () => {
    const { allow, server } = await open()
    // Seen moving with its button down, never seen pressed.
    fireEvent.pointerMove(allow, { pointerId: 7, buttons: 1 })
    await steadied(allow)
    await act(async () => {
      fireEvent.pointerUp(allow, { pointerId: 7 })
      fireEvent.mouseUp(allow, { detail: 1 })
      fireEvent.click(allow, { detail: 1 })
    })
    expect(server.limit).not.toHaveBeenCalled()
    // Held quite still: only let go, never seen moving or pressed.
    await steadied(allow)
    await act(async () => {
      fireEvent.pointerUp(allow, { pointerId: 8 })
      fireEvent.mouseUp(allow, { detail: 1 })
      fireEvent.click(allow, { detail: 1 })
    })
    expect(server.limit).not.toHaveBeenCalled()
  })

  it("counts a pointer seen moving with a button down, or let go, but never seen pressed, as held from before: an activation with no pointer is refused", async () => {
    const { allow, port, server } = await open()
    fireEvent.pointerMove(allow, { pointerId: 7, buttons: 1 })
    await steadied(allow)
    // Still held: refused.
    await act(async () => noPointerClick(allow))
    expect(server.limit).not.toHaveBeenCalled()
    fireEvent.pointerUp(allow, { pointerId: 7 })
    // Allow begins to work again with no pointer down; then one only ever seen let go: refused too.
    act(() => port.layoutChanged())
    await steadied(allow)
    fireEvent.pointerUp(allow, { pointerId: 8 })
    await act(async () => noPointerClick(allow))
    expect(server.limit).not.toHaveBeenCalled()
  })

  it("a click as mouse events allows only when its mousedown came on Allow while Allow worked", async () => {
    const { allow, server } = await open()
    // Its mousedown before Allow worked, its click once it works.
    fireEvent.mouseDown(allow, { detail: 1 })
    await steadied(allow)
    await act(async () => {
      fireEvent.mouseUp(allow, { detail: 1 })
      fireEvent.click(allow, { detail: 1 })
    })
    expect(server.limit).not.toHaveBeenCalled()
    // Its mousedown elsewhere while Allow works.
    await act(async () => {
      fireEvent.mouseDown(screen.getByRole("dialog"), { detail: 1 })
      fireEvent.mouseUp(allow, { detail: 1 })
      fireEvent.click(allow, { detail: 1 })
    })
    expect(server.limit).not.toHaveBeenCalled()
  })

  it("a touch is judged by its pointer press, not by the mouse events that follow it", async () => {
    const { allow, server } = await open()
    await steadied(allow)
    // A fresh touch on Allow while it works: its press is armed, and its mouse events and click follow.
    await act(async () => {
      fireEvent.pointerDown(allow, { pointerType: "touch", pointerId: 9 })
      fireEvent.pointerUp(allow, { pointerType: "touch", pointerId: 9 })
      mouseEventsClick(allow)
    })
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
  })

  it("never allows typing on Allow: the focus came to it before Allow worked, and every key but Tab starts the wait over", async () => {
    const { allow, server } = await open()
    // Tab, meant for the person's own form, before Allow works: the focus comes to Allow.
    fireEvent.keyDown(screen.getByRole("button", { name: "Not now" }), { key: "Tab" })
    act(() => allow.focus())
    await steadied(allow)
    // They type "My video".
    for (const key of ["M", "y", " ", "v", "i", "d", "e", "o"]) {
      await act(async () => {
        fireEvent.keyDown(allow, { key })
        if (key === " ") spaceUp(allow)
        else fireEvent.keyUp(allow, { key })
      })
      expect(allow, key).toHaveAttribute("aria-disabled", "true")
    }
    expect(server.limit).not.toHaveBeenCalled()
    // After a pause, Space on an Allow the focus came to before it worked still starts the wait over.
    await steadied(allow)
    await act(async () => {
      fireEvent.keyDown(allow, { key: " " })
      spaceUp(allow)
    })
    expect(server.limit).not.toHaveBeenCalled()
    expect(allow).toHaveAttribute("aria-disabled", "true")
    // Tabbing away and back once it works brings the focus to it in this ready period: then Space allows.
    await steadied(allow)
    fireEvent.keyDown(allow, { key: "Tab" })
    act(() => screen.getByRole("button", { name: "Not now" }).focus())
    fireEvent.keyDown(screen.getByRole("button", { name: "Not now" }), { key: "Tab" })
    act(() => allow.focus())
    expect(allow).toHaveAttribute("aria-disabled", "false")
    await act(async () => {
      fireEvent.keyDown(allow, { key: " " })
      spaceUp(allow)
    })
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
  })

  it("never allows Space on an Allow the focus came to by a click before it worked", async () => {
    const { allow, server } = await open()
    // A click where Allow appeared, before it works: a browser that focuses a button as it is pressed leaves the focus on it.
    await act(async () => {
      fireEvent.pointerDown(allow, { pointerId: 1 })
      allow.focus()
      pointerRelease(allow, 1)
    })
    expect(server.limit).not.toHaveBeenCalled()
    await steadied(allow)
    // Space, the editor's play key: refused, and the wait starts over.
    await act(async () => {
      fireEvent.keyDown(allow, { key: " " })
      spaceUp(allow)
    })
    expect(server.limit).not.toHaveBeenCalled()
    expect(allow).toHaveAttribute("aria-disabled", "true")
  })

  it("never allows a touch let go before Allow worked whose mouse events and click come once it works, nor one the dialog opened under", async () => {
    const { allow, port, server } = await open()
    fireEvent.pointerDown(allow, { pointerType: "touch", pointerId: 5 })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 250))
    })
    fireEvent.pointerUp(allow, { pointerType: "touch", pointerId: 5 })
    await steadied(allow)
    await act(async () => mouseEventsClick(allow))
    expect(server.limit).not.toHaveBeenCalled()
    // A finger the dialog opened under, let go before Allow works without being seen pressed, then its mouse events.
    act(() => port.layoutChanged())
    fireEvent.pointerUp(allow, { pointerType: "touch", pointerId: 6 })
    await steadied(allow)
    await act(async () => mouseEventsClick(allow))
    expect(server.limit).not.toHaveBeenCalled()
    // The same finger held until Allow works, then let go.
    act(() => port.layoutChanged())
    await steadied(allow)
    await act(async () => {
      fireEvent.pointerUp(allow, { pointerType: "touch", pointerId: 7 })
      mouseEventsClick(allow)
    })
    expect(server.limit).not.toHaveBeenCalled()
    // Once the wait starts over with no pointer down and none active since, a screen reader's mouse events allow.
    act(() => port.layoutChanged())
    await steadied(allow)
    await act(async () => mouseEventsClick(allow))
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
  })

  it("never allows Space after Tab brought the focus to Allow before it worked, and a pause", async () => {
    const { allow, server } = await open()
    fireEvent.keyDown(screen.getByRole("button", { name: "Not now" }), { key: "Tab" })
    act(() => allow.focus())
    await steadied(allow)
    await act(async () => {
      fireEvent.keyDown(allow, { key: " " })
      spaceUp(allow)
    })
    expect(server.limit).not.toHaveBeenCalled()
  })

  it("never allows Space after the wait started over, though the focus came to Allow in an earlier ready period", async () => {
    const { allow, port, server } = await open()
    await steadied(allow)
    tabToAllow(allow)
    act(() => port.layoutChanged())
    await steadied(allow)
    await act(async () => {
      fireEvent.keyDown(allow, { key: " " })
      spaceUp(allow)
    })
    expect(server.limit).not.toHaveBeenCalled()
  })

  it("counts a key pressed once Allow works as from before once the wait has started over, until it is let go", async () => {
    const { allow, server } = await open()
    await steadied(allow)
    // A key pressed while Allow works starts the wait over; held until Allow works again, then let go.
    fireEvent.keyDown(document.body, { key: "a", code: "KeyA" })
    expect(allow).toHaveAttribute("aria-disabled", "true")
    await steadied(allow)
    await act(async () => {
      fireEvent.keyUp(document.body, { key: "a", code: "KeyA" })
      noPointerClick(allow)
    })
    expect(server.limit).not.toHaveBeenCalled()
  })

  it("starts its wait over when a pointer is let go before Allow works", async () => {
    const { allow } = await open()
    fireEvent.pointerDown(allow, { pointerType: "touch", pointerId: 5 })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300))
    })
    fireEvent.pointerUp(allow, { pointerType: "touch", pointerId: 5 })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300))
    })
    // 0.6 s after the press, 0.3 s after it was let go: still waiting.
    expect(allow).toHaveAttribute("aria-disabled", "true")
  })

  it("never allows a touch pressed and let go before Allow works whose mouse events come once it works; a screen reader's, with no pointer events in this wait, allows", async () => {
    const { allow, port, server } = await open()
    fireEvent.pointerDown(allow, { pointerType: "touch", pointerId: 5 })
    fireEvent.pointerUp(allow, { pointerType: "touch", pointerId: 5 })
    await steadied(allow)
    await act(async () => mouseEventsClick(allow))
    expect(server.limit).not.toHaveBeenCalled()
    act(() => port.layoutChanged())
    await steadied(allow)
    await act(async () => mouseEventsClick(allow))
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
  })

  it("never allows mouse events whose mousedown came on Allow in an earlier ready period", async () => {
    const { allow, port, server } = await open()
    await steadied(allow)
    fireEvent.mouseDown(allow, { detail: 1 })
    act(() => port.layoutChanged())
    await steadied(allow)
    await act(async () => {
      fireEvent.mouseUp(allow, { detail: 1 })
      fireEvent.click(allow, { detail: 1 })
    })
    expect(server.limit).not.toHaveBeenCalled()
  })

  it("opens in the browser's top layer where it can, so nothing in the page is drawn over it, and closes other layers as it opens", async () => {
    const showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "")
    })
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", { value: showModal, configurable: true })
    const dismiss = vi.spyOn(toast, "dismiss")
    try {
      await open()
      expect(showModal).toHaveBeenCalledTimes(1)
      expect(showModal.mock.contexts[0]).toBe(screen.getByRole("dialog"))
      expect(dismiss).toHaveBeenCalled()
    } finally {
      delete (HTMLDialogElement.prototype as { showModal?: unknown }).showModal
    }
  })

  it("is not ready while something is drawn over Allow, refuses a click then, and Escape does not answer for a dialog covered", async () => {
    const cover = document.createElement("div")
    document.body.appendChild(cover)
    let onTop = false
    const { allow, server } = await open()
    document.elementFromPoint = (() => (onTop ? allow : cover)) as typeof document.elementFromPoint
    try {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 800))
      })
      expect(allow).toHaveAttribute("aria-disabled", "true")
      // Escape while covered: nothing is answered.
      fireEvent.keyDown(document, { key: "Escape" })
      expect(screen.getByRole("dialog")).toBeInTheDocument()
      onTop = true
      await steadied(allow)
      // Covered again as it is pressed: refused, and the wait starts over.
      onTop = false
      await act(async () => pointerClick(allow))
      expect(server.limit).not.toHaveBeenCalled()
      expect(allow).toHaveAttribute("aria-disabled", "true")
    } finally {
      delete (document as { elementFromPoint?: unknown }).elementFromPoint
      cover.remove()
    }
  })

  it("is never drawn ready as it first appears: the wait counts from then", async () => {
    const { allow } = await open()
    expect(allow).toHaveAttribute("aria-disabled", "true")
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300))
    })
    expect(allow).toHaveAttribute("aria-disabled", "true")
  })

  it("is not ready while the focus is outside the dialog (another element, or no element of the panel), and waits again once it comes back", async () => {
    const { allow } = await open()
    const notNow = screen.getByRole("button", { name: "Not now" })
    await steadied(allow)
    // The focus moves to an element outside the dialog.
    const outside = document.createElement("button")
    document.body.appendChild(outside)
    act(() => outside.focus())
    expect(allow).toHaveAttribute("aria-disabled", "true")
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 700))
    })
    expect(allow).toHaveAttribute("aria-disabled", "true")
    // Back in the dialog: the wait starts over from there.
    act(() => notNow.focus())
    expect(allow).toHaveAttribute("aria-disabled", "true")
    await steadied(allow)
    // The focus leaves for something the panel cannot see (another frame): no element of the panel has it.
    act(() => notNow.blur())
    await tick()
    expect(allow).toHaveAttribute("aria-disabled", "true")
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 700))
    })
    expect(allow).toHaveAttribute("aria-disabled", "true")
    act(() => notNow.focus())
    await steadied(allow)
    outside.remove()
  })

  it("is not ready while the panel's own window does not have the focus (it is in the editor's page)", async () => {
    const { allow, port } = await open()
    vi.spyOn(document, "hasFocus").mockReturnValue(false)
    act(() => port.layoutChanged())
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 700))
    })
    expect(allow).toHaveAttribute("aria-disabled", "true")
    // The focus back with no blur seen (a focus event would start a new period, in which only their next input counts).
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    act(() => port.layoutChanged())
    await steadied(allow)
  })

  it("is not ready, and allows nothing, while the page says the panel is hidden; waits again once it is shown", async () => {
    const { allow, port, server } = await open()
    const shown = vi.spyOn(port, "panelShown").mockReturnValue(false)
    act(() => port.layoutChanged())
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 700))
    })
    expect(allow).toHaveAttribute("aria-disabled", "true")
    await act(async () => noPointerClick(allow))
    expect(server.limit).not.toHaveBeenCalled()
    shown.mockReturnValue(true)
    act(() => port.layoutChanged())
    expect(allow).toHaveAttribute("aria-disabled", "true")
    await steadied(allow)
    await act(async () => noPointerClick(allow))
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
  })

  it("forgets a key or a pointer whose release was never seen once the window lost and regained the focus", async () => {
    const { allow, server } = await open()
    // A key held as the person switched away: its release is never seen.
    fireEvent.keyDown(document.body, { key: "a", code: "KeyA" })
    // A pointer pressed elsewhere whose release is never seen either.
    fireEvent.pointerDown(document.body, { pointerId: 4 })
    await steadied(allow)
    await act(async () => noPointerClick(allow))
    expect(server.limit).not.toHaveBeenCalled()
    fireEvent.blur(window)
    fireEvent.focus(window)
    // Back in the panel, the person presses a key in it again (a focus alone is not them).
    await act(async () => {
      fireEvent.keyDown(document.body, { key: "Tab", code: "Tab" })
      fireEvent.keyUp(document.body, { key: "Tab", code: "Tab" })
    })
    await steadied(allow)
    await act(async () => noPointerClick(allow))
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
  })

  it("never lets Space arm on a focus a script moved onto Allow", async () => {
    const { allow, server } = await open()
    await steadied(allow)
    // No Tab, no press on Allow: a script moved the focus (a focus trap returning it, say).
    act(() => allow.focus())
    await act(async () => {
      fireEvent.keyDown(allow, { key: " " })
      spaceUp(allow)
    })
    expect(server.limit).not.toHaveBeenCalled()
    expect(allow).toHaveAttribute("aria-disabled", "true")
  })

  it("arms nothing in the moment the wait starts over, before anything is drawn again", async () => {
    const { allow, port, server } = await open()
    await steadied(allow)
    // The layout changes, and a second pointer presses Allow before anything is drawn again.
    await act(async () => {
      port.layoutChanged()
      fireEvent.pointerDown(allow, { pointerId: 2 })
      fireEvent.pointerUp(allow, { pointerId: 2 })
      fireEvent.click(allow, { detail: 1 })
    })
    expect(server.limit).not.toHaveBeenCalled()
  })

  it("never lets a ready period found under the old amount begin in the moment the amount changes: a press on Allow then is refused", async () => {
    const { allow, server } = await open()
    await steadied(allow)
    fireEvent.click(screen.getAllByRole("radio")[1]!)
    await act(async () => {
      fireEvent.pointerDown(allow, { pointerId: 3 })
      fireEvent.pointerUp(allow, { pointerId: 3 })
      fireEvent.click(allow, { detail: 1 })
    })
    expect(server.limit).not.toHaveBeenCalled()
    await steadied(allow)
    await act(async () => {
      fireEvent.pointerDown(allow, { pointerId: 4 })
      fireEvent.pointerUp(allow, { pointerId: 4 })
      fireEvent.click(allow, { detail: 1 })
    })
    expect(server.limit).toHaveBeenCalledTimes(1)
  })

  it("after a limit too low or one not set, Allow does not work in the moment the dialog changes, nor until it has waited again", async () => {
    const { allow, server } = await open()
    const seen: Array<string | null> = []
    const observer = new MutationObserver(() => seen.push(allow.getAttribute("aria-disabled")))
    observer.observe(allow, { attributes: true, attributeFilter: ["aria-disabled"] })
    for (const answer of [
      { ok: false, status: 409, code: "limit_below_run", transient: false, details: { required: 75 } },
      { ok: false, status: 503, code: "store_unavailable", transient: true },
    ]) {
      vi.mocked(server.limit).mockResolvedValueOnce(answer as never)
      await steadied(allow)
      seen.length = 0
      await act(async () => pointerClick(allow))
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100))
      })
      expect(seen, answer.code).not.toContain("false")
      expect(allow).toHaveAttribute("aria-disabled", "true")
    }
    observer.disconnect()
    expect(server.limit).toHaveBeenCalledTimes(2)
  })

  it("clicking again and again as mouse events before Allow works never allows", async () => {
    const { allow, server } = await open()
    for (let i = 0; i < 4; i++) {
      await act(async () => mouseEventsClick(allow))
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 300))
      })
      expect(allow, `click ${i + 1}`).toHaveAttribute("aria-disabled", "true")
    }
    expect(server.limit).not.toHaveBeenCalled()
  })

  it("a click as mouse events before Allow works allows nothing and starts the wait over", async () => {
    const { allow, server } = await open()
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300))
    })
    await act(async () => mouseEventsClick(allow))
    expect(server.limit).not.toHaveBeenCalled()
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300))
    })
    expect(allow).toHaveAttribute("aria-disabled", "true")
  })

  it("never allows a touch held from before Allow works, whose mouse events and click come once it is let go", async () => {
    const { allow, server } = await open()
    fireEvent.pointerDown(allow, { pointerType: "touch", pointerId: 5 })
    await steadied(allow)
    await act(async () => {
      fireEvent.pointerUp(allow, { pointerType: "touch", pointerId: 5 })
      fireEvent.mouseDown(allow, { detail: 1 })
      fireEvent.mouseUp(allow, { detail: 1 })
      fireEvent.click(allow, { detail: 1 })
    })
    expect(server.limit).not.toHaveBeenCalled()
  })

  it("an activation with no pointer before Allow works allows nothing and starts the wait over", async () => {
    const { allow, server } = await open()
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300))
    })
    await act(async () => noPointerClick(allow))
    expect(server.limit).not.toHaveBeenCalled()
    // 0.6 s after the dialog opened, but 0.3 s after the activation: still waiting.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300))
    })
    expect(allow).toHaveAttribute("aria-disabled", "true")
    expect(server.limit).not.toHaveBeenCalled()
  })

  it("an activation with no pointer allows nothing while a key pressed before Allow worked is still down", async () => {
    const { allow, port, server } = await open()
    act(() => port.layoutChanged())
    fireEvent.keyDown(document.body, { key: "a", code: "KeyA" })
    await steadied(allow)
    await act(async () => noPointerClick(allow))
    expect(server.limit).not.toHaveBeenCalled()
    // Let go: the next one is meant.
    fireEvent.keyUp(document.body, { key: "a", code: "KeyA" })
    await tick()
    await act(async () => noPointerClick(allow))
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
  })

  it("Enter never allows: on Allow, from the number pad, held from before, let go once Allow works, or in the typed limit", async () => {
    const { allow, port, server } = await open()
    const enterClick = (el: HTMLElement, code = "Enter") => {
      fireEvent.keyDown(el, { key: "Enter", code })
      // What a browser's Enter activation of a button would be: a click with no pointer.
      noPointerClick(allow)
    }
    await steadied(allow)
    await act(async () => enterClick(allow))
    await act(async () => {
      fireEvent.keyUp(allow, { key: "Enter", code: "Enter" })
      noPointerClick(allow)
    })
    await tick()
    await act(async () => enterClick(allow, "NumpadEnter"))
    fireEvent.keyUp(allow, { key: "Enter", code: "NumpadEnter" })
    await tick()
    // Held from before Allow works, and let go once it does.
    act(() => port.layoutChanged())
    fireEvent.keyDown(allow, { key: "Enter", code: "Enter" })
    await steadied(allow)
    await act(async () => {
      fireEvent.keyDown(allow, { key: "Enter", code: "Enter", repeat: true })
      noPointerClick(allow)
    })
    await act(async () => {
      fireEvent.keyUp(allow, { key: "Enter", code: "Enter" })
      noPointerClick(allow)
    })
    await tick()
    // In the typed limit: neither it nor Allow is in a form, so Enter there submits nothing; a click it made would allow nothing.
    const dialog = screen.getByRole("dialog")
    const typed = screen.getByLabelText(/Or type a limit/) as HTMLInputElement
    expect(typed.form).toBeNull()
    expect((allow as HTMLButtonElement).form).toBeNull()
    for (const button of Array.from(dialog.querySelectorAll("button"))) expect(button).toHaveAttribute("type", "button")
    await act(async () => enterClick(typed))
    expect(server.limit).not.toHaveBeenCalled()
  })

  it("no label or access key reaches Allow", async () => {
    const { allow, server } = await open()
    await steadied(allow)
    const dialog = screen.getByRole("dialog")
    expect(allow).not.toHaveAttribute("accesskey")
    for (const label of Array.from(dialog.querySelectorAll("label"))) {
      expect(label.contains(allow)).toBe(false)
      expect(label.htmlFor && label.htmlFor === allow.id).toBeFalsy()
    }
    // Choosing a limit by its label is a press elsewhere: Allow waits again, and nothing is allowed.
    await act(async () => pointerClick(dialog.querySelectorAll("label")[1]!))
    expect(server.limit).not.toHaveBeenCalled()
    expect(allow).toHaveAttribute("aria-disabled", "true")
  })

  it("shows the change in the picture as the agent wrote it, since that is what runs", async () => {
    await open({ steps: ["picture"], picture: { instruction: "Replace the sky with a sunset", what: "the sky" } })
    expect(screen.getByRole("dialog")).toHaveTextContent("Replace the sky with a sunset")
  })

  it("takes a limit typed in the unit shown, refuses one below what the run needs, and allows only a whole one", async () => {
    const { allow, server } = await open()
    const field = screen.getByLabelText(/Or type a limit/)
    fireEvent.change(field, { target: { value: "20" } })
    expect(screen.getByRole("dialog")).toHaveTextContent(/at least/)
    expect(field).toHaveAttribute("aria-invalid", "true")
    fireEvent.change(field, { target: { value: "abc" } })
    expect(screen.getByRole("dialog")).toHaveTextContent(/Type an amount from/)
    fireEvent.change(field, { target: { value: "500" } })
    await steadied(allow)
    await act(async () => {
      fireEvent.pointerDown(allow)
      fireEvent.click(allow)
    })
    expect(server.limit).toHaveBeenCalledWith(500, RUN)
  })

  it("keeps the rest of the page inert and the focus inside while open, declines on Escape, and gives the focus back", async () => {
    const before = document.createElement("button")
    document.body.appendChild(before)
    before.focus()
    const { server } = await open()
    const dialog = screen.getByRole("dialog")
    expect(document.querySelector("aside")?.querySelector("[inert]")).not.toBeNull()
    expect(dialog.closest("[inert]")).toBeNull()
    const items = Array.from(dialog.querySelectorAll<HTMLElement>("button, input"))
    items.at(-1)!.focus()
    fireEvent.keyDown(document, { key: "Tab" })
    // Round to the first stop: the part of the card that scrolls, named by the dialog's title.
    expect(document.activeElement).toBe(screen.getByRole("region", { name: /asks to run Edit with AI/ }))
    fireEvent.keyDown(document, { key: "Escape" })
    expect(screen.queryByRole("dialog")).toBeNull()
    await waitFor(() => expect(server.report).toHaveBeenCalledWith(RUN, expect.objectContaining({ state: "declined" })))
    expect(document.querySelector("[inert]")).toBeNull()
    expect(document.activeElement).toBe(before)
    before.remove()
  })

  it("declines, posting no limit, when the person's own run took the panel first", async () => {
    const { allow, server } = await open()
    // The person starts their own run anyway (the page behind the dialog is inert in a browser).
    run.hold = true
    const [box] = screen.getAllByRole("textbox").filter((el) => el.tagName === "TEXTAREA")
    fireEvent.change(box!, { target: { value: "Cut the pauses" } })
    fireEvent.click(screen.getByRole("button", { name: /^(Edit the video|Make it)/ }))
    await screen.findByText(/Reading your request|Working/)
    await steadied(allow)
    await act(async () => {
      fireEvent.pointerDown(allow)
      fireEvent.click(allow)
    })
    expect(server.limit).not.toHaveBeenCalled()
    expect(screen.queryByRole("dialog")).toBeNull()
    await waitFor(() => expect(server.report).toHaveBeenCalledWith(RUN, expect.objectContaining({ state: "declined" })))
    run.release?.()
  })
  const cardOf = () => screen.getByRole("dialog").firstElementChild as HTMLElement
  const wait = (ms: number) =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, ms))
    })
  // One browser's tap: its pointerdown and pointerup are the finger's (id 0), the click that follows names a mouse (id 1).
  const fingerDown = (el: HTMLElement, pointerId = 0) => fireEvent.pointerDown(el, { pointerId, pointerType: "touch" })
  const fingerUp = (el: HTMLElement, pointerId = 0, init: PointerEventInit = {}) => fireEvent.pointerUp(el, { pointerId, pointerType: "touch", ...init })
  const tapClick = (el: HTMLElement) => fireEvent(el, new PointerEvent("click", { bubbles: true, cancelable: true, detail: 1, pointerId: 1, pointerType: "mouse" }))

  it("allows a tap on Allow once it works whose click names another pointer than its press (one browser's way)", async () => {
    const { allow, server } = await open()
    await steadied(allow)
    await act(async () => {
      fingerDown(allow)
      fingerUp(allow)
      tapClick(allow)
    })
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
  })

  it("never allows such a tap pressed before Allow worked, let go off Allow, or with another pointer, click or key between its release and its click", async () => {
    const { allow, port, server } = await open()
    // Pressed before Allow worked, let go once it works.
    fingerDown(allow)
    await steadied(allow)
    await act(async () => {
      fingerUp(allow)
      tapClick(allow)
    })
    expect(server.limit).not.toHaveBeenCalled()
    act(() => port.layoutChanged())
    await steadied(allow)
    // Let go on something else.
    await act(async () => {
      fingerDown(allow)
      fingerUp(screen.getByRole("button", { name: "Not now" }))
      tapClick(allow)
    })
    expect(server.limit).not.toHaveBeenCalled()
    // A finger is held to the element it pressed: let go over something else there, it is not let go on Allow.
    const cover = document.createElement("div")
    document.body.appendChild(cover)
    document.elementFromPoint = ((x: number) => (x === 999 ? cover : allow)) as typeof document.elementFromPoint
    try {
      await act(async () => {
        fingerDown(allow)
        fingerUp(allow, 0, { clientX: 999, clientY: 0 })
        tapClick(allow)
      })
      expect(server.limit).not.toHaveBeenCalled()
    } finally {
      delete (document as { elementFromPoint?: unknown }).elementFromPoint
      cover.remove()
    }
    // Another pointer let go between the finger's release and its click.
    await act(async () => {
      fingerDown(allow)
      fingerUp(allow)
      fireEvent.pointerUp(allow, { pointerId: 5 })
      tapClick(allow)
    })
    expect(server.limit).not.toHaveBeenCalled()
    // A click elsewhere between them (the click that follows is not the next thing after the release).
    await act(async () => {
      fingerDown(allow)
      fingerUp(allow)
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("heading"), { detail: 0 })
      tapClick(allow)
    })
    expect(server.limit).not.toHaveBeenCalled()
    // A key between them.
    await act(async () => {
      fingerDown(allow)
      fingerUp(allow)
      fireEvent.keyDown(allow, { key: "Tab" })
      tapClick(allow)
    })
    expect(server.limit).not.toHaveBeenCalled()
    // Still working all along: the tap itself, with nothing between, allows.
    expect(allow).toHaveAttribute("aria-disabled", "false")
    await act(async () => {
      fingerDown(allow)
      fingerUp(allow)
      tapClick(allow)
    })
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
  })

  it("puts the focus on the dialog itself, so a stray Space or Enter presses nothing, before or after Allow works", async () => {
    const { allow, server } = await open()
    const card = cardOf()
    expect(card).toHaveFocus()
    expect(screen.getByRole("button", { name: "Not now" })).not.toHaveFocus()
    for (const key of [" ", "Enter"]) {
      fireEvent.keyDown(card, { key })
      fireEvent.keyUp(card, { key })
    }
    await steadied(allow)
    for (const key of [" ", "Enter"]) {
      fireEvent.keyDown(card, { key })
      fireEvent.keyUp(card, { key })
    }
    expect(screen.getByRole("dialog")).toBeInTheDocument()
    expect(server.limit).not.toHaveBeenCalled()
    expect(server.report).not.toHaveBeenCalledWith(RUN, expect.objectContaining({ state: "declined" }))
  })

  it("keeps the app's name, the price and both buttons reachable however long the agent's texts are, and sets those texts off as the app's words", async () => {
    await open({ steps: ["music", "picture"], musicStyle: "M".repeat(200), picture: { instruction: "P".repeat(300), what: "the sky" } })
    const dialog = screen.getByRole("dialog")
    // Centred only while it fits: a card taller than the panel starts at its top, where it scrolls from.
    expect(cardOf().className.split(/\s+/)).toContain("m-auto")
    expect(dialog.className.split(/\s+/)).not.toEqual(expect.arrayContaining(["items-center"]))
    expect(dialog.className.split(/\s+/)).not.toEqual(expect.arrayContaining(["justify-center"]))
    expect(dialog.className.split(/\s+/)).toContain("overflow-y-auto")
    // A name with no spaces breaks anywhere rather than running out of the card.
    expect(within(screen.getByRole("dialog")).getByRole("heading").querySelector("span")!.className).toContain("[overflow-wrap:anywhere]")
    // The agent's texts: each in its own block labelled as the app's words, a few lines shown, the rest scrolled inside it.
    // Each block has a name of its own that begins with the caption shown and says which text it holds.
    // All but the card's foot scrolls inside the card, reachable by keyboard and named by the dialog's title; the foot
    // (both buttons and the line under them) stays in place below it.
    const scrolls = screen.getByRole("region", { name: /asks to run Edit with AI/ })
    expect(scrolls.className.split(/\s+/)).toEqual(expect.arrayContaining(["overflow-y-auto", "min-h-24", "shrink"]))
    expect(scrolls).toHaveAttribute("tabindex", "0")
    expect(scrolls).toContainElement(within(dialog).getByRole("heading"))
    for (const button of within(dialog).getAllByRole("button")) expect(scrolls).not.toContainElement(button)
    expect(cardOf().lastElementChild).toContainElement(screen.getByRole("button", { name: "Allow" }))
    // The card is at most the panel's height, so the foot stays on screen; never so short that what scrolls has no room.
    expect(cardOf().className.split(/\s+/)).toContain("max-h-[max(100%,16rem)]")
    expect(cardOf().lastElementChild!.className.split(/\s+/)).toContain("shrink-0")
    const words = within(dialog).getAllByRole("region").filter((r) => r !== scrolls)
    expect(words.map((w) => w.getAttribute("aria-label"))).toEqual(["The app wrote: music", "The app wrote: change in the picture"])
    expect(screen.getByRole("region", { name: "The app wrote: music" }).textContent).toBe("M".repeat(200))
    expect(screen.getByRole("region", { name: "The app wrote: change in the picture" }).textContent).toBe("P".repeat(300))
    const captions = [...dialog.querySelectorAll("figcaption")]
    expect(captions.map((c) => c.textContent)).toEqual(["The app wrote:", "The app wrote:"])
    for (const block of words) {
      expect(block.className.split(/\s+/)).toEqual(expect.arrayContaining(["max-h-12", "overflow-y-auto", "[overflow-wrap:anywhere]"]))
      // Reachable by keyboard to scroll it.
      expect(block).toHaveAttribute("tabindex", "0")
      expect(block.querySelector("blockquote")).not.toBeNull()
    }
  })

  it("moves a focus that came to Allow before it worked off Allow as it begins to work, says it works, and one Tab brings the focus back as a fresh arrival", async () => {
    const { allow, server } = await open()
    const said = within(screen.getByRole("dialog")).getAllByRole("status").find((el) => el.getAttribute("aria-live") === "polite")!
    const notNow = screen.getByRole("button", { name: "Not now" })
    // Tab before Allow works: the focus comes to Allow.
    act(() => notNow.focus())
    fireEvent.keyDown(notNow, { key: "Tab" })
    expect(allow).toHaveFocus()
    expect(said).toHaveTextContent("")
    await steadied(allow)
    // As it begins to work, the focus leaves Allow for the dialog itself (the ring visibly leaves Allow), and it is said.
    expect(allow).not.toHaveFocus()
    expect(cardOf()).toHaveFocus()
    expect(said).toHaveTextContent("Allow is ready")
    // Space now presses nothing, and the wait starts over (and is said again as it ends).
    await act(async () => {
      fireEvent.keyDown(cardOf(), { key: " " })
      fireEvent.keyUp(cardOf(), { key: " " })
    })
    expect(server.limit).not.toHaveBeenCalled()
    expect(said).toHaveTextContent("")
    await steadied(allow)
    expect(said).toHaveTextContent("Allow is ready")
    // One Tab brings the focus back to Allow, as the person's own arrival in this ready period: Space allows.
    fireEvent.keyDown(cardOf(), { key: "Tab" })
    expect(allow).toHaveFocus()
    await act(async () => {
      fireEvent.keyDown(allow, { key: " " })
      spaceUp(allow)
    })
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
  })

  it("moves the focus itself on every Tab and Shift+Tab, among its own controls in order (a radio group is one stop), so no browser's Tab leaves it", async () => {
    const { allow } = await open()
    const scrolls = screen.getByRole("region", { name: /asks to run Edit with AI/ })
    const notNow = screen.getByRole("button", { name: "Not now" })
    const radios = screen.getAllByRole("radio")
    const typed = screen.getByLabelText(/Or type a limit/)
    const tab = (shiftKey = false) => {
      const at = document.activeElement as HTMLElement
      const event = createEvent.keyDown(at, { key: "Tab", shiftKey })
      fireEvent(at, event)
      return event.defaultPrevented
    }
    expect(cardOf()).toHaveFocus()
    // In the order they are seen: the part that scrolls, its controls, then the foot.
    for (const next of [scrolls, radios[0]!, typed, notNow, allow, scrolls]) {
      // Where one browser's Tab skips buttons and leaves the dialog for the page.
      expect(tab()).toBe(true)
      expect(next).toHaveFocus()
    }
    // Backwards: from the first stop to the dialog itself, and from the dialog itself to the first stop.
    expect(tab(true)).toBe(true)
    expect(cardOf()).toHaveFocus()
    expect(tab(true)).toBe(true)
    expect(scrolls).toHaveFocus()
    act(() => allow.focus())
    expect(tab(true)).toBe(true)
    expect(notNow).toHaveFocus()
    expect(tab(true)).toBe(true)
    expect(typed).toHaveFocus()
    // Control+Tab and Command+Tab are the browser's own: left alone.
    for (const mod of [{ ctrlKey: true }, { metaKey: true }]) {
      const event = createEvent.keyDown(notNow, { key: "Tab", ...mod })
      act(() => notNow.focus())
      fireEvent(notNow, event)
      expect(event.defaultPrevented).toBe(false)
      expect(notNow).toHaveFocus()
    }
    // The checked radio is the group's stop.
    act(() => radios[2]!.click())
    act(() => notNow.focus())
    tab(true)
    tab(true)
    expect(radios[2]).toHaveFocus()
  })

  it("never brings the focus to Allow backwards: no run of Shift+Tab from anywhere reaches it, so Shift+Tab then Space never allows; Tab on to Allow then Space does", async () => {
    const { allow, server } = await open()
    const scrolls = screen.getByRole("region", { name: /asks to run Edit with AI/ })
    const shiftTabs = () => {
      for (let i = 0; i < 12; i++) {
        fireEvent.keyDown(document.activeElement!, { key: "Tab", shiftKey: true })
        expect(allow).not.toHaveFocus()
      }
    }
    // From each control and from the dialog itself.
    for (const from of [cardOf(), scrolls, screen.getAllByRole("radio")[0]!, screen.getByLabelText(/Or type a limit/), screen.getByRole("button", { name: "Not now" }), allow]) {
      act(() => from.focus())
      shiftTabs()
    }
    // From the dialog itself as Allow begins to work with the focus on it (moved off it, its Tab brings it back).
    act(() => allow.focus())
    await steadied(allow)
    expect(cardOf()).toHaveFocus()
    shiftTabs()
    // Shift+Tab then Space from the dialog itself: the focus is on the part that scrolls, never Allow.
    act(() => cardOf().focus())
    fireEvent.keyDown(cardOf(), { key: "Tab", shiftKey: true })
    expect(scrolls).toHaveFocus()
    await act(async () => {
      fireEvent.keyDown(scrolls, { key: " " })
      spaceUp(scrolls)
    })
    expect(server.limit).not.toHaveBeenCalled()
    // Forwards past the other controls to Allow, then Space: allowed.
    await steadied(allow)
    expect(scrolls).toHaveFocus()
    for (let i = 0; i < 4; i++) fireEvent.keyDown(document.activeElement!, { key: "Tab" })
    expect(allow).toHaveFocus()
    await act(async () => {
      fireEvent.keyDown(allow, { key: " " })
      spaceUp(allow)
    })
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
  })

  it("reads a modifier alone as nothing: it never starts the wait over, and one held from before does not refuse a screen reader's click", async () => {
    const { allow, port, server } = await open()
    await steadied(allow)
    fireEvent.keyDown(document.body, { key: "Control", code: "ControlLeft", ctrlKey: true })
    expect(allow).toHaveAttribute("aria-disabled", "false")
    fireEvent.keyUp(document.body, { key: "Control", code: "ControlLeft" })
    // Held from before the wait started over, and still held as a screen reader activates Allow (Control+Option+Space).
    act(() => port.layoutChanged())
    fireEvent.keyDown(document.body, { key: "Control", code: "ControlLeft", ctrlKey: true })
    fireEvent.keyDown(document.body, { key: "Alt", code: "AltLeft", ctrlKey: true, altKey: true })
    await steadied(allow)
    // Let go just as the screen reader's click comes: a modifier let go is no key from before either.
    await act(async () => {
      fireEvent.keyUp(document.body, { key: "Alt", code: "AltLeft" })
      fireEvent.keyUp(document.body, { key: "Control", code: "ControlLeft" })
      noPointerClick(allow)
    })
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
  })

  it("allows Space after Option+Tab brought the focus to Allow once it works (a screen reader's way)", async () => {
    const { allow, server } = await open()
    const notNow = screen.getByRole("button", { name: "Not now" })
    act(() => notNow.focus())
    await steadied(allow)
    fireEvent.keyDown(notNow, { key: "Alt", code: "AltLeft", altKey: true })
    fireEvent.keyDown(notNow, { key: "Tab", code: "Tab", altKey: true })
    expect(allow).toHaveFocus()
    fireEvent.keyUp(allow, { key: "Tab", code: "Tab", altKey: true })
    fireEvent.keyUp(allow, { key: "Alt", code: "AltLeft" })
    await act(async () => {
      fireEvent.keyDown(allow, { key: " " })
      spaceUp(allow)
    })
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
  })

  it("never arms on a modifier alone, and a click made with a modifier held follows the usual rules", async () => {
    const { allow, port, server } = await open()
    // A key from before still down: an activation with nothing armed is refused while it is.
    act(() => port.layoutChanged())
    fireEvent.keyDown(document.body, { key: "a", code: "KeyA" })
    await steadied(allow)
    tabToAllow(allow)
    for (const key of ["Shift", "Control", "Alt", "Meta", "CapsLock", "Fn"]) {
      fireEvent.keyDown(allow, { key })
      fireEvent.keyUp(allow, { key })
    }
    await act(async () => noPointerClick(allow))
    expect(server.limit).not.toHaveBeenCalled()
    expect(allow).toHaveAttribute("aria-disabled", "false")
    fireEvent.keyUp(document.body, { key: "a", code: "KeyA" })
    await tick()
    // A press on Allow with Shift held is a press like any other.
    fireEvent.keyDown(document.body, { key: "Shift", code: "ShiftLeft", shiftKey: true })
    await act(async () => {
      fireEvent.pointerDown(allow, { pointerId: 1, shiftKey: true })
      fireEvent.pointerUp(allow, { pointerId: 1, shiftKey: true })
      fireEvent.click(allow, { detail: 1, shiftKey: true })
    })
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
  })

  it("is hidden whenever it is not open, and Allow neither works nor allows once the dialog is no longer open", async () => {
    const { allow, server } = await open()
    const dialog = screen.getByRole("dialog")
    const classes = dialog.className.split(/\s+/)
    expect(classes).toContain("open:flex")
    expect(classes).not.toContain("flex")
    await steadied(allow)
    // Closed by the browser, its close event not yet come.
    act(() => dialog.removeAttribute("open"))
    await act(async () => pointerClick(allow))
    expect(server.limit).not.toHaveBeenCalled()
    expect(allow).toHaveAttribute("aria-disabled", "true")
    await wait(700)
    expect(allow).toHaveAttribute("aria-disabled", "true")
  })

  it("does not work while the dialog is open but not modal, where the browser has modal dialogs", async () => {
    const real = Element.prototype.matches
    const showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "")
      this.dataset.modal = "1"
    })
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", { value: showModal, configurable: true })
    const matches = vi.spyOn(Element.prototype, "matches").mockImplementation(function (this: Element, selector: string) {
      return selector === ":modal" ? (this as HTMLElement).dataset.modal === "1" : real.call(this, selector)
    })
    try {
      const { allow, port, server } = await open()
      expect(showModal).toHaveBeenCalledTimes(1)
      await steadied(allow)
      // No longer modal (the browser took it out of its top layer): refused, and it does not work again.
      const dialog = screen.getByRole("dialog")
      act(() => {
        delete dialog.dataset.modal
      })
      await act(async () => pointerClick(allow))
      expect(server.limit).not.toHaveBeenCalled()
      act(() => port.layoutChanged())
      await wait(700)
      expect(allow).toHaveAttribute("aria-disabled", "true")
    } finally {
      matches.mockRestore()
      delete (HTMLDialogElement.prototype as { showModal?: unknown }).showModal
    }
  })

  it("declines, as Not now does, when the browser asks to close the dialog (a back gesture) or closes it, and not when it closes after the agent stopped the run", async () => {
    const { port, server } = await open()
    const declined = (runId: string) => vi.mocked(server.report).mock.calls.some(([id, body]) => id === runId && body.state === "declined")
    const cancel = new Event("cancel", { cancelable: true })
    act(() => {
      // Escape and the browser's close request in one moment: one answer.
      fireEvent.keyDown(document, { key: "Escape" })
      screen.getByRole("dialog").dispatchEvent(cancel)
    })
    expect(cancel.defaultPrevented).toBe(true)
    await waitFor(() => expect(declined(RUN)).toBe(true))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(vi.mocked(server.report).mock.calls.filter(([id, body]) => id === RUN && body.state === "declined")).toHaveLength(1)
    expect(screen.queryByRole("dialog")).toBeNull()
    // Closed by the browser.
    const second = "run_7c9e6679-7425-40de-944b-e07fc1f90ae7"
    await port.controls()!.start({ runId: second, quote: await quoted(port), awaitingPerson: true, limit: { set: true, credits: 10, spent: 5, left: 5 } })
    const dialog = await screen.findByRole("dialog")
    // A close event while it is still open (open again by then) is no close.
    act(() => {
      dialog.dispatchEvent(new Event("close"))
    })
    expect(screen.getByRole("dialog")).toBe(dialog)
    act(() => {
      dialog.removeAttribute("open")
      dialog.dispatchEvent(new Event("close"))
    })
    await waitFor(() => expect(declined(second)).toBe(true))
    // The agent stops the third run while it waits: the dialog closes, and that close is no answer.
    const close = vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute("open")
      this.dispatchEvent(new Event("close"))
    })
    Object.defineProperty(HTMLDialogElement.prototype, "close", { value: close, configurable: true })
    try {
      const third = "run_9b2e1f4c-5d6a-4e7b-8c9d-0a1b2c3d4e5f"
      await port.controls()!.start({ runId: third, quote: await quoted(port), awaitingPerson: true, limit: { set: true, credits: 10, spent: 5, left: 5 } })
      await screen.findByRole("dialog")
      act(() => {
        port.controls()!.stop(third)
      })
      expect(close).toHaveBeenCalled()
      await wait(50)
      expect(declined(third)).toBe(false)
    } finally {
      delete (HTMLDialogElement.prototype as { close?: unknown }).close
    }
  })

  it("does not start its wait over for what the agent does that the dialog does not show: a video added during a press", async () => {
    const { allow, port, server } = await open()
    await steadied(allow)
    fireEvent.pointerDown(allow, { pointerId: 1 })
    act(() => port.addVideo({ mediaId: "media-7", url: "https://cdn.example.com/b-roll.mp4", name: "b-roll.mp4" }))
    expect(allow).toHaveAttribute("aria-disabled", "false")
    await act(async () => pointerRelease(allow, 1))
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
  })

  it("begins to work while the agent adds videos again and again, and starts over when the session's limit changes", async () => {
    const { allow, port } = await open()
    for (let i = 0; i < 8; i++) {
      act(() => port.addVideo({ mediaId: `media-${i + 10}`, url: `https://cdn.example.com/${i}.mp4`, name: `${i}.mp4` }))
      await wait(100)
    }
    expect(allow).toHaveAttribute("aria-disabled", "false")
    act(() => port.setLimit({ set: true, credits: 500, spent: 5, left: 495 }))
    expect(allow).toHaveAttribute("aria-disabled", "true")
  })

  it("gives the focus back as it closes only while the panel still has the focus: never takes it from the page around the panel", async () => {
    const before = document.createElement("button")
    document.body.appendChild(before)
    before.focus()
    const { port } = await open()
    expect(cardOf()).toHaveFocus()
    // The person went on in the page around the panel; then the agent stops the run.
    vi.spyOn(document, "hasFocus").mockReturnValue(false)
    act(() => {
      port.controls()!.stop(RUN)
    })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(before).not.toHaveFocus()
    before.remove()
  })

  it("shows the limit the server now holds once one was set, though the app stopped the run while it was being set", async () => {
    const { allow, port, server } = await open()
    let answer: () => void = () => {}
    vi.mocked(server.limit).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = () => resolve({ ok: true, value: { limit: { set: true, credits: 65, spent: 5, left: 60 }, starting: true } })
        }),
    )
    await steadied(allow)
    await act(async () => pointerClick(allow))
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
    act(() => {
      port.controls()!.stop(RUN)
    })
    expect(screen.queryByRole("dialog")).toBeNull()
    await act(async () => answer())
    expect(port.limit()).toEqual({ set: true, credits: 65, spent: 5, left: 60 })
    expect(await screen.findByRole("group", { name: "Spending limit for this session" })).toHaveTextContent("This app may spend up to 65")
  })

  it("leaves the question open, saying the limit could not be set, when no session is there to set it in", async () => {
    const { allow, port, server } = await open()
    // The session ended while the dialog waits (its limit with it: the wait starts over).
    act(() => port.setServer(null))
    await steadied(allow)
    await act(async () => pointerClick(allow))
    expect(server.limit).not.toHaveBeenCalled()
    expect(await screen.findByText("The limit could not be set. Try again.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Not now" })).toHaveAttribute("aria-disabled", "false")
  })
})

describe("a dialog the app opens while the person is in the page around the panel", () => {
  // The browser's top layer without the focus. jsdom has a popover's hiding style but not its top layer: shown, it drops it.
  const stubPopover = () => {
    const shown = vi.fn(function (this: HTMLElement) {
      this.removeAttribute("popover")
    })
    Object.defineProperty(HTMLElement.prototype, "showPopover", { value: shown, configurable: true })
    Object.defineProperty(HTMLElement.prototype, "hidePopover", { value: () => {}, configurable: true })
    return shown
  }
  const unstubPopover = () => {
    delete (HTMLElement.prototype as { showPopover?: unknown }).showPopover
    delete (HTMLElement.prototype as { hidePopover?: unknown }).hidePopover
  }
  const steadied = (allow: HTMLElement) => waitFor(() => expect(allow).toHaveAttribute("aria-disabled", "false"), { timeout: 2_000 })
  const pointerClick = (el: HTMLElement) => {
    fireEvent.pointerDown(el, { pointerId: 1 })
    fireEvent.pointerUp(el, { pointerId: 1 })
    fireEvent.click(el, { detail: 1 })
  }

  it("opens on top without taking the focus, and Allow cannot begin to work until the person presses in the panel: a focus that arrives otherwise is not them", async () => {
    const shown = stubPopover()
    const outside = document.createElement("input")
    document.body.appendChild(outside)
    outside.focus()
    vi.spyOn(document, "hasFocus").mockReturnValue(false)
    // A browser with modal dialogs (jsdom has none): showModal takes the focus, so it is not called until the person is here.
    const real = Element.prototype.matches
    const showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "")
      this.dataset.modal = "1"
    })
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", { value: showModal, configurable: true })
    const matches = vi.spyOn(Element.prototype, "matches").mockImplementation(function (this: Element, selector: string) {
      return selector === ":modal" ? (this as HTMLElement).dataset.modal === "1" : real.call(this, selector)
    })
    try {
      const { port, server } = setup()
      await waitFor(() => expect(port.controls()).not.toBeNull())
      await port.controls()!.start({ runId: RUN, quote: await quoted(port), awaitingPerson: true, limit: { set: true, credits: 10, spent: 5, left: 5 } })
      const dialog = await screen.findByRole("dialog")
      expect(shown).toHaveBeenCalledTimes(1)
      expect(showModal).not.toHaveBeenCalled()
      expect(dialog).toHaveAttribute("open")
      // The person's typing stays where it was.
      expect(outside).toHaveFocus()
      const allow = screen.getByRole("button", { name: "Allow" })
      const card = dialog.firstElementChild as HTMLElement
      // A script of the page around the panel gives the panel the focus, onto the dialog: the person has not pressed anything in it.
      vi.spyOn(document, "hasFocus").mockReturnValue(true)
      act(() => card.focus())
      fireEvent.focus(window)
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 700))
      })
      expect(allow).toHaveAttribute("aria-disabled", "true")
      // Their first press in the panel, on Allow itself: never Allow's, and the wait starts from it.
      await act(async () => pointerClick(allow))
      expect(server.limit).not.toHaveBeenCalled()
      // Modal now, the focus on the dialog itself.
      expect(showModal).toHaveBeenCalledTimes(1)
      expect(card).toHaveFocus()
      await steadied(allow)
      await act(async () => pointerClick(allow))
      expect(server.limit).toHaveBeenCalledWith(65, RUN)
    } finally {
      matches.mockRestore()
      delete (HTMLDialogElement.prototype as { showModal?: unknown }).showModal
      unstubPopover()
      outside.remove()
    }
  })

  it("is never left hidden as a popover the browser would not show: it opens modal as before", async () => {
    Object.defineProperty(HTMLElement.prototype, "showPopover", {
      value: () => {
        throw new DOMException("not shown", "InvalidStateError")
      },
      configurable: true,
    })
    Object.defineProperty(HTMLElement.prototype, "hidePopover", { value: () => {}, configurable: true })
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    try {
      const { port, server } = setup()
      await waitFor(() => expect(port.controls()).not.toBeNull())
      personInPanel()
      await port.controls()!.start({ runId: RUN, quote: await quoted(port), awaitingPerson: true, limit: { set: true, credits: 10, spent: 5, left: 5 } })
      const dialog = await screen.findByRole("dialog")
      expect(dialog.parentElement).not.toHaveAttribute("popover")
      const allow = screen.getByRole("button", { name: "Allow" })
      await steadied(allow)
      await act(async () => pointerClick(allow))
      expect(server.limit).toHaveBeenCalledWith(65, RUN)
    } finally {
      unstubPopover()
    }
  })

  it("counts a key, a press that became a scroll, or a screen reader's activation in the panel as the person being there too, each never Allow's", async () => {
    stubPopover()
    const firsts: Array<[string, (allow: HTMLElement, card: HTMLElement) => void]> = [
      ["a key", (_allow, card) => {
        fireEvent.keyDown(card, { key: "Tab" })
        fireEvent.keyUp(document.activeElement!, { key: "Tab" })
      }],
      ["a press the browser cancelled (a scroll)", (_allow, card) => {
        fireEvent.pointerDown(card, { pointerId: 3, pointerType: "touch" })
        fireEvent.pointerCancel(card, { pointerId: 3, pointerType: "touch" })
      }],
      ["a screen reader's activation of Allow, with no pointer or key", (allow) => fireEvent.click(allow, { detail: 0 })],
    ]
    try {
      for (const [what, first] of firsts) {
        vi.spyOn(document, "hasFocus").mockReturnValue(false)
        const { port, server } = setup()
        await waitFor(() => expect(port.controls()).not.toBeNull())
        await port.controls()!.start({ runId: RUN, quote: await quoted(port), awaitingPerson: true, limit: { set: true, credits: 10, spent: 5, left: 5 } })
        const dialog = await screen.findByRole("dialog")
        const allow = screen.getByRole("button", { name: "Allow" })
        const card = dialog.firstElementChild as HTMLElement
        vi.spyOn(document, "hasFocus").mockReturnValue(true)
        act(() => card.focus())
        await act(async () => first(allow, card))
        expect(server.limit, what).not.toHaveBeenCalled()
        await steadied(allow)
        await act(async () => pointerClick(allow))
        expect(server.limit, what).toHaveBeenCalledWith(65, RUN)
        cleanup()
        vi.clearAllMocks()
      }
    } finally {
      unstubPopover()
    }
  })
})

describe("where the browser tells whether Allow is seen unhidden (the page around the panel included)", () => {
  afterEach(() => vi.unstubAllGlobals())
  /** An IntersectionObserver whose entries say `isVisible` (v2) or not; `report` calls back the one watching an element. */
  const stubObserver = (v2: boolean, throws = false) => {
    const observers: Array<{ readonly callback: IntersectionObserverCallback; readonly targets: Element[] }> = []
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        readonly targets: Element[] = []
        readonly callback: IntersectionObserverCallback
        constructor(callback: IntersectionObserverCallback) {
          if (throws) throw new Error("not here")
          this.callback = callback
          observers.push(this)
        }
        observe(el: Element) {
          this.targets.push(el)
        }
        unobserve() {}
        disconnect() {}
        takeRecords() {
          return []
        }
      },
    )
    vi.stubGlobal("IntersectionObserverEntry", v2 ? class { get isVisible() { return false } } : class {})
    return (el: Element, isVisible: boolean) =>
      act(() => {
        for (const o of observers) if (o.targets.includes(el)) o.callback([{ target: el, isVisible, isIntersecting: true } as unknown as IntersectionObserverEntry], o as unknown as IntersectionObserver)
      })
  }
  const open = async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    const env = setup()
    await waitFor(() => expect(env.port.controls()).not.toBeNull())
    personInPanel()
    await env.port.controls()!.start({ runId: RUN, quote: await quoted(env.port), awaitingPerson: true, limit: { set: true, credits: 10, spent: 5, left: 5 } })
    await screen.findByRole("dialog")
    return { ...env, allow: screen.getByRole("button", { name: "Allow" }) }
  }
  const steadied = (allow: HTMLElement) => waitFor(() => expect(allow).toHaveAttribute("aria-disabled", "false"), { timeout: 2_000 })
  const pointerClick = (el: HTMLElement) => {
    fireEvent.pointerDown(el, { pointerId: 1 })
    fireEvent.pointerUp(el, { pointerId: 1 })
    fireEvent.click(el, { detail: 1 })
  }
  const wait = (ms: number) =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, ms))
    })

  it("does not work until the browser says Allow is seen, starts over when it is hidden, and refuses a click then", async () => {
    const report = stubObserver(true)
    const { allow, server } = await open()
    await wait(700)
    expect(allow).toHaveAttribute("aria-disabled", "true")
    report(allow, true)
    await steadied(allow)
    // Something the page around the panel draws comes over Allow.
    report(allow, false)
    expect(allow).toHaveAttribute("aria-disabled", "true")
    await act(async () => pointerClick(allow))
    expect(server.limit).not.toHaveBeenCalled()
    await wait(700)
    expect(allow).toHaveAttribute("aria-disabled", "true")
    report(allow, true)
    await steadied(allow)
    await act(async () => pointerClick(allow))
    expect(server.limit).toHaveBeenCalledWith(65, RUN)
  })

  it("works as before where the browser cannot tell: an observer without that, or one that cannot be made", async () => {
    for (const [v2, throws] of [
      [false, false],
      [true, true],
    ] as const) {
      stubObserver(v2, throws)
      const { allow } = await open()
      await steadied(allow)
      cleanup()
      vi.unstubAllGlobals()
    }
  })
})
