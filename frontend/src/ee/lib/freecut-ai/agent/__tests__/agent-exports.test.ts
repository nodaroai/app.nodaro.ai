import { afterEach, describe, expect, it, vi } from "vitest"
import { NODARO_AGENT_EXPORT, NODARO_AGENT_EXPORT_CANCEL } from "../agent-protocol"
import { harness } from "./command-harness"
import { ASSET, EXP, EXP2, exportFlowHarness, runPortWith } from "./export-harness"

/**
 * An agent's export commands as the tab carries them out: refused before
 * anything is shown or sent where the page or the editor cannot export, on a
 * read grant, while another export or a run is held; asked of the person first
 * when the session has not allowed exports yet; else told to the page and
 * answered by its first state, or cancelled when none comes in time.
 */
const CAPS = ["edit-ops", "timeline-read", "playback", "presence", "agent-session", "agent-export"]
const START = { exportId: EXP, expectRevision: 7, size: "1080", quality: "high", awaitingPerson: false }

function setup({ page = ["agent-export"], caps = CAPS, grant = "edit" as "read" | "edit", runs = runPortWith().port } = {}) {
  const ex = exportFlowHarness({ runs })
  const h = harness({ exports: ex.flow, runs, pageAbilities: () => page, capabilities: () => caps, grant })
  /** Starts the command without waiting for its answer. */
  const send = (kind: string, args: Record<string, unknown>, budgetMs = 10_000) => {
    const command = h.command(kind, args, { budgetMs })
    h.runner.run(command)
    return command.commandId
  }
  const replyOf = (commandId: string) => h.replies.find((r) => r.commandId === commandId)
  return { ...ex, ...h, send, replyOf }
}

afterEach(() => vi.useRealTimers())

describe("export_start refusals", () => {
  it("refuses on a page that cannot export, naming it, before the grant and with nothing shown or sent", async () => {
    const s = setup({ page: [], grant: "read" })
    const answer = await s.answer("export_start", START, { budgetMs: 10_000 })
    expect(answer?.error).toMatchObject({ code: "export_unavailable_here", details: { missing: "page" } })
    expect(s.posted).toEqual([])
    expect(s.flow.held()).toBeNull()
  })

  it("refuses on an editor that cannot export, naming it", async () => {
    const s = setup({ caps: CAPS.filter((c) => c !== "agent-export") })
    const answer = await s.answer("export_start", START, { budgetMs: 10_000 })
    expect(answer?.error).toMatchObject({ code: "export_unavailable_here", details: { missing: "editor" } })
    expect(s.posted).toEqual([])
  })

  it("refuses a read grant once the page and the editor can export", async () => {
    const s = setup({ grant: "read" })
    expect((await s.answer("export_start", START, { budgetMs: 10_000 }))?.error?.code).toBe("read_only_session")
    expect((await s.answer("export_cancel", { exportId: EXP }, { budgetMs: 5_000 }))?.error?.code).toBe("read_only_session")
    expect(s.posted).toEqual([])
  })

  it("refuses a start with a malformed id or settings", async () => {
    const s = setup()
    expect((await s.answer("export_start", { ...START, exportId: "exp_1" }))?.error?.code).toBe("invalid_command")
    expect((await s.answer("export_start", { ...START, size: "4k" }))?.error?.code).toBe("invalid_command")
    expect((await s.answer("export_start", { ...START, expectRevision: -1 }))?.error?.code).toBe("invalid_command")
    expect(s.posted).toEqual([])
  })

  it("refuses a second export while one is held, naming the one held", async () => {
    const s = setup()
    await s.answer("export_start", { ...START, awaitingPerson: true })
    const answer = await s.answer("export_start", { ...START, exportId: EXP2, awaitingPerson: true })
    expect(answer?.error).toMatchObject({ code: "export_busy", details: { exportId: EXP } })
  })

  it("refuses while an Edit with AI run is held in the panel, an agent's or the person's own", async () => {
    const agentRun = setup({ runs: runPortWith(() => "run_0f8fad5b-d9cb-469f-a165-70867728950e").port })
    expect((await agentRun.answer("export_start", START))?.error?.code).toBe("run_busy")
    const own = setup({ runs: runPortWith(() => null, () => true).port })
    expect((await own.answer("export_start", START))?.error?.code).toBe("run_busy")
    expect(own.posted).toEqual([])
  })

  it.each([
    ["revision_changed", "revision_changed", undefined],
    ["nothing_to_export", "nothing_to_export", undefined],
    ["media_missing", "media_missing", undefined],
    ["busy", "export_busy_editor", undefined],
    ["storage_full", "export_failed", { reason: "storage_full" }],
    ["gremlins", "export_failed", { reason: "render_failed" }],
  ])("answers the page's refusal %s as %s", async (reason, code, details) => {
    const s = setup()
    const id = s.send("export_start", START)
    await vi.waitFor(() => expect(s.posted).toHaveLength(1))
    s.page({ exportId: EXP, state: "failed", reason })
    await s.runner.idle()
    expect(s.replyOf(id)?.error).toMatchObject({ code, ...(details ? { details } : {}) })
    expect(s.flow.held()).toBeNull()
  })

  it("cancels on the page and refuses export_not_started when the page says nothing in time", async () => {
    vi.useFakeTimers()
    const s = setup()
    const id = s.send("export_start", START)
    await vi.advanceTimersByTimeAsync(0)
    expect(s.posted).toEqual([{ type: NODARO_AGENT_EXPORT, payload: { exportId: EXP, expectRevision: 7, size: "1080", quality: "high", clientName: "Example Desktop" } }])
    await vi.advanceTimersByTimeAsync(9_000)
    await s.runner.idle()
    expect(s.replyOf(id)?.error?.code).toBe("export_not_started")
    expect(s.posted.at(-1)).toEqual({ type: NODARO_AGENT_EXPORT_CANCEL, payload: { exportId: EXP } })
    // Forgotten: a later state for it is ignored, and another export may start.
    expect(s.flow.held()).toBeNull()
  })
})

describe("export_start that goes", () => {
  it("tells the page and answers rendering on its first state, then reports what follows", async () => {
    const s = setup()
    const id = s.send("export_start", START)
    await vi.waitFor(() => expect(s.posted).toHaveLength(1))
    s.page({ exportId: EXP, state: "rendering", progress: 0 })
    await s.runner.idle()
    expect(s.replyOf(id)).toMatchObject({ ok: true, result: { exportId: EXP, state: "rendering" } })
    s.page({ exportId: EXP, state: "done", assetId: ASSET, version: 3, seconds: 12.5, width: 1920, height: 1080 })
    await vi.waitFor(() => expect(s.reports.at(-1)).toMatchObject({ state: "done", assetId: ASSET, version: 3 }))
    expect(s.flow.held()).toBeNull()
  })

  it("waits for the person when the session has not allowed exports: dialog, the page shown, nothing sent", async () => {
    const s = setup()
    const needsYou = vi.spyOn(s.runs, "needsYou")
    const answer = await s.answer("export_start", { ...START, awaitingPerson: true })
    expect(answer).toMatchObject({ ok: true, result: { exportId: EXP, state: "awaiting_person" } })
    expect(s.flow.waiting()).toEqual({ exportId: EXP, clientName: "Example Desktop" })
    expect(needsYou).toHaveBeenCalledWith(`export:${EXP}`)
    expect(s.posted).toEqual([])
  })
})

describe("export_cancel", () => {
  it("cancels a going export on the page and answers cancelling", async () => {
    const s = setup()
    s.send("export_start", START)
    await vi.waitFor(() => expect(s.posted).toHaveLength(1))
    s.page({ exportId: EXP, state: "rendering" })
    await s.runner.idle()
    const answer = await s.answer("export_cancel", { exportId: EXP }, { budgetMs: 5_000 })
    expect(answer).toMatchObject({ ok: true, result: { exportId: EXP, state: "cancelling" } })
    expect(s.posted.at(-1)).toEqual({ type: NODARO_AGENT_EXPORT_CANCEL, payload: { exportId: EXP } })
  })

  it("closes a question still waiting for the person and reports it cancelled by the agent, telling the page nothing", async () => {
    const s = setup()
    await s.answer("export_start", { ...START, awaitingPerson: true })
    const answer = await s.answer("export_cancel", { exportId: EXP }, { budgetMs: 5_000 })
    expect(answer).toMatchObject({ ok: true, result: { state: "cancelling" } })
    expect(s.flow.waiting()).toBeNull()
    expect(s.posted).toEqual([])
    await vi.waitFor(() => expect(s.reports).toEqual([{ seq: 1, state: "cancelled", by: "agent" }]))
  })

  it("refuses an export the tab does not hold", async () => {
    const s = setup()
    expect((await s.answer("export_cancel", { exportId: EXP2 }, { budgetMs: 5_000 }))?.error).toMatchObject({ code: "export_not_found", details: { exportId: EXP2 } })
  })

  it("is not kept waiting behind a start waiting for the page's first state", async () => {
    vi.useFakeTimers()
    const s = setup()
    s.send("export_start", START)
    await vi.advanceTimersByTimeAsync(0)
    const cancel = s.send("export_cancel", { exportId: EXP }, 5_000)
    await vi.advanceTimersByTimeAsync(0)
    expect(s.replyOf(cancel)).toMatchObject({ ok: true, result: { state: "cancelling" } })
  })
})

describe("where the page hands the session no export flow", () => {
  it("does not know the export kinds", async () => {
    const h = harness({ capabilities: () => CAPS, pageAbilities: () => ["agent-export"] })
    expect((await h.answer("export_start", START))?.error?.code).toBe("unknown_command")
  })
})
