import { afterEach, describe, expect, it, vi } from "vitest"
import { browserClock } from "../agent-stream"
import { createRunPort, type RunControls, type RunPort } from "../run-port"
import { harness } from "./command-harness"

/**
 * The four run commands as the tab carries them out, and an agent's edits
 * during an agent's run: held to the run's safe points, never ahead of them.
 */
const RUN = "run_0f8fad5b-d9cb-469f-a165-70867728950e"
const QUOTE = "q_7c9e6679-7425-40de-944b-e07fc1f90ae7"
const PLAN = { steps: ["pauses", "music"], musicStyle: "calm piano" }
const SERVER_QUOTE = { quoteId: QUOTE, plan: PLAN, asked: null, video: { mediaId: "media-1", name: "take.mp4", seconds: 60 }, willDo: [{ step: "pauses" }, { step: "music" }], parts: [{ part: "music", credits: 33, estimate: false, price: { kind: "fixed", items: [{ creditId: "suno", count: 1 }] } }], unpriced: [], total: 33, estimate: false }
const LIMIT = { set: true, credits: 100, spent: 0, left: 100 }

function controls(overrides: Partial<RunControls> = {}): RunControls {
  return {
    quote: vi.fn(async () => ({ ok: true as const, value: { video: null, willDo: [], cannot: [], alreadyDone: [], parts: [] } })),
    start: vi.fn(async () => ({ ok: true as const, value: { state: "starting" } })),
    answer: vi.fn(() => ({ ok: true as const, value: null })),
    stop: vi.fn(() => ({ ok: true as const, value: null })),
    held: vi.fn(() => RUN),
    stopAgentRuns: vi.fn(),
    ...overrides,
  }
}

function withPort(panel: RunControls | null = controls(), grant: "read" | "edit" = "edit") {
  const port = createRunPort({ clock: browserClock })
  if (panel) port.register(panel)
  return { port, h: harness({ runs: port, grant }) }
}

afterEach(() => vi.useRealTimers())

describe("the run commands", () => {
  it("are not this panel's to run without a run port: answered as any unknown kind", async () => {
    const h = harness()
    const answer = await h.answer("run_quote", { plan: PLAN, video: null })
    expect(answer).toMatchObject({ ok: false, error: { code: "unknown_command" } })
  })

  it("answer run_unavailable_here when no panel registered its controls, or runs are off", async () => {
    const { h } = withPort(null)
    expect(await h.answer("run_quote", { plan: PLAN })).toMatchObject({ ok: false, error: { code: "run_unavailable_here" } })
    const on = withPort()
    on.port.setOffered("off")
    expect(await on.h.answer("run_quote", { plan: PLAN })).toMatchObject({ ok: false, error: { code: "run_unavailable_here" } })
  })

  it("quote: hands the panel the plan as it reads it, and the agent the quote", async () => {
    const panel = controls()
    const { h, port } = withPort(panel)
    const answer = await h.answer("run_quote", { plan: { steps: ["music", "pauses"] }, video: "media-1" })
    expect(answer).toMatchObject({ ok: true, result: { parts: [] } })
    expect(panel.quote).toHaveBeenCalledWith({ steps: ["pauses", "music"] }, "media-1")
    // A run command comes only from a server that offers runs.
    expect(port.offered()).toBe("on")
  })

  it("quote: refuses a plan the panel cannot run, and a video named by anything but a media id", async () => {
    const { h } = withPort()
    expect(await h.answer("run_quote", { plan: { steps: ["fly"] } })).toMatchObject({ ok: false, error: { code: "invalid_command" } })
    expect(await h.answer("run_quote", { plan: PLAN, video: "https://example.com/v.mp4" })).toMatchObject({ ok: false, error: { code: "invalid_command" } })
  })

  it("start: hands the panel the server's quote and the person's limit, and answers how it stands", async () => {
    const panel = controls({ start: vi.fn(async () => ({ ok: true as const, value: { state: "awaiting_person" } })) })
    const { h } = withPort(panel)
    const answer = await h.answer("run_start", { runId: RUN, quote: SERVER_QUOTE, awaitingPerson: true, limit: LIMIT }, { budgetMs: 10_000 })
    expect(answer).toMatchObject({ ok: true, result: { runId: RUN, state: "awaiting_person" } })
    expect(panel.start).toHaveBeenCalledWith(expect.objectContaining({ runId: RUN, awaitingPerson: true, limit: LIMIT, quote: expect.objectContaining({ quoteId: QUOTE, total: 33 }) }))
  })

  it("start: passes on the panel's refusal with its details (a changed quote, the person's own run)", async () => {
    const panel = controls({ start: vi.fn(async () => ({ ok: false as const, code: "run_busy", message: "busy", details: { by: "person" } })) })
    const { h } = withPort(panel)
    expect(await h.answer("run_start", { runId: RUN, quote: SERVER_QUOTE, awaitingPerson: false, limit: LIMIT })).toMatchObject({ ok: false, error: { code: "run_busy", details: { by: "person" } } })
  })

  it("answer and stop: hand the panel the run, the question and the answer", async () => {
    const panel = controls({ answer: vi.fn(() => ({ ok: false as const, code: "already_answered", message: "", details: { by: "person" } })) })
    const { h } = withPort(panel)
    expect(await h.answer("run_answer", { runId: RUN, questionId: "q1", answer: "yes" }, { budgetMs: 5_000 })).toMatchObject({ ok: false, error: { code: "already_answered", details: { by: "person" } } })
    expect(panel.answer).toHaveBeenCalledWith(RUN, "q1", true)
    expect(await h.answer("run_stop", { runId: RUN }, { budgetMs: 5_000 })).toMatchObject({ ok: true, result: { runId: RUN } })
    expect(panel.stop).toHaveBeenCalledWith(RUN)
  })

  it("need an edit grant to start, answer or stop; a quote only reads", async () => {
    const { h } = withPort(controls(), "read")
    expect(await h.answer("run_start", { runId: RUN, quote: SERVER_QUOTE, awaitingPerson: false, limit: LIMIT })).toMatchObject({ ok: false, error: { code: "read_only_session" } })
    expect(await h.answer("run_quote", { plan: PLAN })).toMatchObject({ ok: true })
  })
})

describe("an agent's edits while an agent's run is going", () => {
  const holdRun = (port: RunPort) => port.gate.begin()

  it("an apply waits for the run's safe point, then applies", async () => {
    const { h, port } = withPort()
    holdRun(port)
    const sent = h.command("apply", { batchId: "b_00000000-0000-4000-8000-000000000001", label: "Trim", expectRevision: 7, ops: [{ op: "trimItem", id: "v1", from: 0 }] })
    h.runner.run(sent)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(h.link.applyOps).not.toHaveBeenCalled()
    await port.gate.pass()
    await h.runner.idle()
    expect(h.link.applyOps).toHaveBeenCalledTimes(1)
    expect(h.replies.at(-1)).toMatchObject({ commandId: sent.commandId, ok: true })
  })

  it("an apply the run left no gap for is refused run_busy, nothing applied", async () => {
    vi.useFakeTimers()
    const { h, port } = withPort()
    holdRun(port)
    const sent = h.command("apply", { batchId: "b_00000000-0000-4000-8000-000000000002", label: "Trim", expectRevision: 7, ops: [{ op: "trimItem", id: "v1", from: 0 }] }, { budgetMs: 25_000, receivedAt: Date.now() })
    h.runner.run(sent)
    await vi.advanceTimersByTimeAsync(25_000)
    await h.runner.idle()
    expect(h.link.applyOps).not.toHaveBeenCalled()
    expect(h.replies.at(-1)).toMatchObject({ commandId: sent.commandId, ok: false, error: { code: "run_busy", details: { runId: RUN } } })
  })

  it("a read passes at once, and a stop is never kept waiting behind a held edit", async () => {
    const panel = controls()
    const { h, port } = withPort(panel)
    holdRun(port)
    h.runner.run(h.command("apply", { batchId: "b_00000000-0000-4000-8000-000000000003", label: "Trim", expectRevision: 7, ops: [{ op: "trimItem", id: "v1", from: 0 }] }))
    const stop = h.command("run_stop", { runId: RUN }, { budgetMs: 5_000 })
    h.runner.run(stop)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(panel.stop).toHaveBeenCalledWith(RUN)
    expect(h.replies.find((r) => r.commandId === stop.commandId)).toMatchObject({ ok: true })
    port.gate.end()
    await h.runner.idle()
  })

  it("with no agent's run going, edits apply as before", async () => {
    const { h } = withPort()
    await h.answer("apply", { batchId: "b_00000000-0000-4000-8000-000000000004", label: "Trim", expectRevision: 7, ops: [{ op: "trimItem", id: "v1", from: 0 }] })
    expect(h.link.applyOps).toHaveBeenCalledTimes(1)
  })
})
