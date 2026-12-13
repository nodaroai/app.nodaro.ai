import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"

/**
 * The panel's side of an agent's Edit with AI run, through its run port: the
 * quote, the start (at once, or after the person's Allow), the run attributed
 * to the app that asked, its question, the agent's stop, and runs turned off.
 */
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
    expect(server.limit).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.click(allow)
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
    expect(await screen.findByText(/Left of this session's spending limit/, undefined, { timeout: 4_000 })).toHaveTextContent("40")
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
      fireEvent.click(allow)
    })
    expect(server.limit).not.toHaveBeenCalled()
    expect(screen.queryByRole("dialog")).toBeNull()
    await waitFor(() => expect(server.report).toHaveBeenCalledWith(RUN, expect.objectContaining({ state: "declined" })))
    run.release?.()
  })
})
