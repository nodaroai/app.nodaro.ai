import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"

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

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(run, { calls: [], question: false, hold: false, release: null })
  trust.untrusted = false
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
    expect(screen.getByRole("button", { name: "Not now" })).toHaveFocus()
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
    // Enter starts the wait over, as every key but Tab, Shift and an armed Space does.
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
  const open = async (plan?: { steps: string[]; picture?: { instruction: string; what?: string } }) => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    const env = setup()
    await waitFor(() => expect(env.port.controls()).not.toBeNull())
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
  // The person's Tab from Not now to Allow (the browser moves the focus as the Tab's default action).
  const tabToAllow = (allow: HTMLElement) => {
    fireEvent.keyDown(screen.getByRole("button", { name: "Not now" }), { key: "Tab" })
    act(() => allow.focus())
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
      fireEvent.pointerDown(allow, { pointerType: "touch" })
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

  it("never allows typing on Allow: the focus came to it before Allow worked, and every key but Tab and Shift starts the wait over", async () => {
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
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    fireEvent.focus(window)
    await steadied(allow)
  })

  it("forgets a key or a pointer whose release was never seen once the window lost and regained the focus", async () => {
    const { allow, server } = await open()
    // Meta held as the person switched away (Cmd+Tab): its release is never seen.
    fireEvent.keyDown(document.body, { key: "Meta", code: "MetaLeft" })
    // A pointer pressed elsewhere whose release is never seen either.
    fireEvent.pointerDown(document.body, { pointerId: 4 })
    await steadied(allow)
    await act(async () => noPointerClick(allow))
    expect(server.limit).not.toHaveBeenCalled()
    fireEvent.blur(window)
    fireEvent.focus(window)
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
    expect(document.activeElement).toBe(items[0])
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
})
