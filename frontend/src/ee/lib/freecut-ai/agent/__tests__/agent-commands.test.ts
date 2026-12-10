import { afterEach, describe, expect, it, vi } from "vitest"
import { EditorLinkError } from "../../editor-link"
import { harness } from "./command-harness"

/**
 * An agent's commands, carried out in the tab one at a time: read the
 * timeline, apply a batch, undo the agent's own newest batch. An edit or an
 * undo the editor never answered is never answered for it either, and never
 * turns into a second edit or a second undo.
 */
afterEach(() => vi.useRealTimers())

// The server always sends the revision the batch was built on.
const APPLY = { label: "Trim intro", agent: "cutter", ops: [{ op: "removeItems", ids: ["a"] }], batchId: "b_1", expectRevision: 41 }

describe("every command", () => {
  it("is refused as editor_too_old when the editor cannot take agent commands", async () => {
    const h = harness({ capabilities: () => ["edit-ops", "timeline-read"] })
    expect(await h.answer("timeline", { withOperations: false })).toMatchObject({ ok: false, error: { code: "editor_too_old" } })
    expect(h.link.readTimeline).not.toHaveBeenCalled()
  })

  it("an edit on a read-only session is refused without asking the editor", async () => {
    const h = harness({ grant: "read" })
    for (const [kind, args] of [["apply", APPLY], ["undo", { agent: "cutter", batchId: "b_1" }], ["add_media", { requestId: "add_1", items: [] }]] as const) {
      expect(await h.answer(kind, args)).toMatchObject({ ok: false, error: { code: "read_only_session" } })
    }
    expect(h.link.applyOps).not.toHaveBeenCalled()
    expect(h.link.undoBatch).not.toHaveBeenCalled()
  })

  it("is refused while the session's project is not the one open (a saved version is being looked at)", async () => {
    const h = harness({ projectOpen: () => false })
    expect(await h.answer("timeline", { withOperations: false })).toMatchObject({ ok: false, error: { code: "project_not_open" } })
  })

  it("runs one at a time, in the order they came", async () => {
    const h = harness()
    const order: string[] = []
    let release: () => void = () => undefined
    h.link.readTimeline.mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve({ revision: 1, timeline: {} }))))
    h.link.applyOps.mockImplementationOnce(async () => {
      order.push("apply")
      return { ok: true, results: [], revision: 2 }
    })
    h.runner.run(h.command("timeline", { withOperations: false }))
    h.runner.run(h.command("apply", APPLY))
    await Promise.resolve()
    expect(h.link.applyOps).not.toHaveBeenCalled()
    order.push("timeline")
    release()
    await h.runner.idle()
    expect(order).toEqual(["timeline", "apply"])
    expect(h.replies).toHaveLength(2)
  })

  it("a command delivered twice runs once", async () => {
    const h = harness()
    const command = h.command("apply", APPLY)
    h.runner.run(command)
    h.runner.run(command)
    await h.runner.idle()
    expect(h.link.applyOps).toHaveBeenCalledTimes(1)
  })

  it("a command that waited until less than 5 s of its budget was left is refused without starting", async () => {
    const h = harness()
    const reply = await h.answer("apply", APPLY, { receivedAt: Date.now() - 26_000, budgetMs: 30_000 })
    expect(reply).toMatchObject({ ok: false, error: { code: "tab_was_busy" } })
    expect(h.link.applyOps).not.toHaveBeenCalled()
  })

  it("asks the editor for no longer than the budget allows, keeping time to answer", async () => {
    vi.useFakeTimers()
    const h = harness()
    await h.answer("timeline", { withOperations: false }, { budgetMs: 15_000 })
    expect(h.link.readTimeline.mock.calls[0]![0].timeoutMs).toBe(13_500)
  })

  it("an answer the server could not take for a moment is sent again; a late one is not", async () => {
    vi.useFakeTimers()
    const outcomes = [{ ok: false, status: 503, code: "store_unavailable", transient: true }, { ok: true, value: null }]
    const reply = vi.fn(async () => outcomes.shift() as never)
    const h = harness({ reply })
    h.runner.run(h.command("timeline", { withOperations: false }))
    await vi.advanceTimersByTimeAsync(5_000)
    expect(reply).toHaveBeenCalledTimes(2)
    const late = vi.fn(async () => ({ ok: false as const, status: 410, code: "late_answer", transient: false }))
    const g = harness({ reply: late })
    g.runner.run(g.command("timeline", { withOperations: false }))
    await vi.advanceTimersByTimeAsync(5_000)
    expect(late).toHaveBeenCalledTimes(1)
  })

  it("an answer is posted for no longer than the command's budget, and never for less than 5 s (a late answer still arrives)", async () => {
    vi.useFakeTimers()
    const h = harness()
    await h.answer("timeline", { withOperations: false }, { budgetMs: 20_000 })
    expect(h.reply.mock.calls[0]![1]).toEqual({ timeoutMs: 20_000 })
    const g = harness()
    await g.answer("timeline", { withOperations: false }, { receivedAt: Date.now() - 18_000, budgetMs: 24_000 })
    expect(g.reply.mock.calls[0]![1]).toEqual({ timeoutMs: 6_000 })
    const late = harness()
    let answer: (value: { ok: boolean; results: unknown[]; revision: number }) => void = () => undefined
    late.link.applyOps.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    late.runner.run(late.command("apply", APPLY, { budgetMs: 20_000 }))
    await vi.advanceTimersByTimeAsync(30_000)
    answer({ ok: true, results: [], revision: 3 })
    await late.runner.idle()
    expect(late.reply.mock.calls[0]![1]).toEqual({ timeoutMs: 5_000 })
  })
})

describe("an editor that keeps the deadline (agent-deadline)", () => {
  const DEADLINE_CAPS = ["edit-ops", "timeline-read", "playback", "presence", "agent-session", "agent-deadline"]
  const UNDO = { agent: "cutter", batchId: "b_1" }

  it("is handed the command's deadline, as the tab counted it, less 500 ms for a large batch to finish, with every edit and undo", async () => {
    const h = harness({ capabilities: () => DEADLINE_CAPS })
    const receivedAt = Date.now()
    await h.answer("apply", APPLY, { receivedAt, budgetMs: 25_000 })
    expect(h.link.applyOps.mock.calls[0]![2]).toMatchObject({ commitBy: receivedAt + 25_000 - 500, batchId: "b_1" })
    await h.answer("undo", UNDO, { receivedAt, budgetMs: 10_000 })
    expect(h.link.undoBatch.mock.calls[0]![1]).toMatchObject({ commitBy: receivedAt + 10_000 - 500 })
  })

  it("an edit starts with any of its budget left, the editor refusing to commit after the deadline", async () => {
    const h = harness({ capabilities: () => DEADLINE_CAPS })
    expect(await h.answer("apply", APPLY, { receivedAt: Date.now() - 27_000, budgetMs: 30_000 })).toMatchObject({ ok: true, result: { applied: true } })
    expect(await h.answer("undo", UNDO, { receivedAt: Date.now() - 8_000, budgetMs: 10_000 })).toMatchObject({ ok: true, result: { undone: true } })
  })

  it("an edit whose budget already ran out, or whose commitBy has come, is still refused without starting", async () => {
    vi.useFakeTimers()
    const h = harness({ capabilities: () => DEADLINE_CAPS })
    expect(await h.answer("apply", APPLY, { receivedAt: Date.now() - 31_000, budgetMs: 30_000 })).toMatchObject({ ok: false, error: { code: "tab_was_busy" } })
    expect(await h.answer("apply", APPLY, { receivedAt: Date.now() - 29_600, budgetMs: 30_000 })).toMatchObject({ ok: false, error: { code: "tab_was_busy" } })
    expect(h.link.applyOps).not.toHaveBeenCalled()
  })

  it("a read still needs 5 s of its budget left to start", async () => {
    const h = harness({ capabilities: () => DEADLINE_CAPS })
    expect(await h.answer("timeline", { withOperations: false }, { receivedAt: Date.now() - 27_000, budgetMs: 30_000 })).toMatchObject({ ok: false, error: { code: "tab_was_busy" } })
  })

  it("an edit the editor refused as too late changed nothing: answered too_late, never kept, and the same batch may be sent again", async () => {
    const h = harness({ capabilities: () => DEADLINE_CAPS })
    h.link.applyOps.mockResolvedValueOnce({ ok: false, reason: "too_late", revision: 7, error: { message: "The deadline (commitBy) passed" } })
    expect(await h.answer("apply", APPLY)).toMatchObject({ ok: false, error: { code: "too_late", details: { revision: 7 } } })
    expect(h.stacks.top("cutter")).toBeUndefined()
    expect(h.stacks.wasSent("b_1")).toBe(false)
    expect(await h.answer("apply", APPLY)).toMatchObject({ ok: true, result: { applied: true, batchId: "b_1" } })
    expect(h.link.applyOps).toHaveBeenCalledTimes(2)
    expect(h.stacks.top("cutter")?.batchId).toBe("b_1")
  })

  it("an undo the editor refused as too late undid nothing, and the batch stays the agent's", async () => {
    const h = harness({ capabilities: () => DEADLINE_CAPS })
    h.stacks.push("cutter", { batchId: "b_1", label: "Trim intro" })
    h.link.undoBatch.mockResolvedValueOnce({ undone: false, reason: "too_late" })
    expect(await h.answer("undo", UNDO)).toMatchObject({ ok: false, error: { code: "too_late" } })
    expect(h.stacks.top("cutter")?.batchId).toBe("b_1")
  })

  it("an editor without it is handed no deadline, and the floors stay", async () => {
    const h = harness()
    await h.answer("apply", APPLY)
    expect(h.link.applyOps.mock.calls[0]![2]).not.toHaveProperty("commitBy")
    await h.answer("undo", UNDO)
    expect(h.link.undoBatch.mock.calls[0]![1]).not.toHaveProperty("commitBy")
    expect(await h.answer("apply", { ...APPLY, batchId: "b_2" }, { receivedAt: Date.now() - 14_000, budgetMs: 30_000 })).toMatchObject({ ok: false, error: { code: "too_late" } })
    expect(await h.answer("undo", UNDO, { receivedAt: Date.now() - 27_000, budgetMs: 30_000 })).toMatchObject({ ok: false, error: { code: "tab_was_busy" } })
  })
})

describe("timeline", () => {
  it("answers the revision, the timeline, the recent batches and, when asked, the operations", async () => {
    const h = harness()
    h.link.readTimeline.mockResolvedValueOnce({ revision: 41, sequenceId: "s", timeline: { fps: 30 }, recentBatches: [{ label: "Mine", batchId: "b_9" }], operations: [{ op: "removeItems" }] })
    const reply = await h.answer("timeline", { withOperations: true })
    expect(h.link.readTimeline.mock.calls[0]![0]).toMatchObject({ withOperations: true })
    expect(reply).toEqual({
      commandId: expect.any(String),
      ok: true,
      result: { revision: 41, sequenceId: "s", timeline: { fps: 30 }, recentBatches: [{ label: "Mine", batchId: "b_9" }], operations: [{ op: "removeItems" }] },
    })
  })

  it("an editor that reports no revision is too old for agents", async () => {
    const h = harness()
    h.link.readTimeline.mockResolvedValueOnce({ timeline: {} })
    expect(await h.answer("timeline", { withOperations: false })).toMatchObject({ ok: false, error: { code: "editor_too_old" } })
  })
})

describe("apply", () => {
  it("applies the batch with its revision, id and agent, and keeps it as that agent's newest", async () => {
    const h = harness()
    const reply = await h.answer("apply", { ...APPLY, expectRevision: 41 })
    expect(h.link.applyOps).toHaveBeenCalledWith("Trim intro", APPLY.ops, expect.objectContaining({ expectRevision: 41, batchId: "b_1", agent: "cutter" }))
    expect(reply).toMatchObject({ ok: true, result: { applied: true, batchId: "b_1", revision: 8, results: [{ id: "item-1" }] } })
    expect(h.stacks.top("cutter")).toEqual({ batchId: "b_1", label: "Trim intro" })
  })

  it("a batch that comes without the revision it was built on is refused before the editor sees it, and may be sent again with one", async () => {
    const h = harness()
    const { expectRevision: _built, ...bare } = APPLY
    for (const args of [bare, { ...bare, expectRevision: null }, { ...bare, expectRevision: "41" }, { ...bare, expectRevision: -1 }, { ...bare, expectRevision: 4.5 }]) {
      expect(await h.answer("apply", args)).toMatchObject({ ok: false, error: { code: "revision_required" } })
    }
    expect(h.link.applyOps).not.toHaveBeenCalled()
    expect(h.stacks.wasSent("b_1")).toBe(false)
    expect(h.stacks.agents()).toEqual([])
    expect(await h.answer("apply", APPLY)).toMatchObject({ ok: true, result: { applied: true, batchId: "b_1" } })
    expect(h.link.applyOps).toHaveBeenCalledTimes(1)
  })

  it("a batch built on an older revision is refused with both revisions", async () => {
    const h = harness()
    h.link.applyOps.mockResolvedValueOnce({ ok: false, reason: "revision_changed", revision: 44, error: { message: "The timeline changed" } })
    const reply = await h.answer("apply", { ...APPLY, expectRevision: 41 })
    expect(reply).toMatchObject({ ok: false, error: { code: "revision_changed", details: { expectedRevision: 41, revision: 44 } } })
    expect(h.stacks.top("cutter")).toBeUndefined()
  })

  it("an operation the editor refused is named, with the editor's words", async () => {
    const h = harness()
    h.link.applyOps.mockResolvedValueOnce({ ok: false, reason: "op_failed", failedIndex: 0, revision: 41, error: { message: "No item a", index: 0 } })
    expect(await h.answer("apply", APPLY)).toMatchObject({ ok: false, error: { code: "op_failed", message: "No item a", details: { failedIndex: 0, revision: 41 } } })
  })

  it("an edit the editor never answered is not answered either, and is kept as the agent's", async () => {
    const h = harness()
    h.link.applyOps.mockRejectedValueOnce(new EditorLinkError("no-answer"))
    expect(await h.answer("apply", APPLY)).toBeUndefined()
    expect(h.stacks.top("cutter")).toEqual({ batchId: "b_1", label: "Trim intro" })
  })

  it("is never posted with less budget left than the editor may wait for the person to let go of a drag", async () => {
    const h = harness()
    const reply = await h.answer("apply", APPLY, { receivedAt: Date.now() - 14_000, budgetMs: 30_000 })
    expect(reply).toMatchObject({ ok: false, error: { code: "too_late" } })
    expect(h.link.applyOps).not.toHaveBeenCalled()
    expect(h.stacks.wasSent("b_1")).toBe(false)
  })

  it("waits past the budget for the editor's answer, and still sends it", async () => {
    vi.useFakeTimers()
    const h = harness()
    let answer: (value: { ok: boolean; results: unknown[]; revision: number }) => void = () => undefined
    h.link.applyOps.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    h.runner.run(h.command("apply", APPLY, { budgetMs: 20_000 }))
    await vi.advanceTimersByTimeAsync(0)
    // The editor may take longer than the budget (a drag held): it is given time past it.
    expect(h.link.applyOps.mock.calls[0]![2]!.timeoutMs).toBeGreaterThan(20_000)
    await vi.advanceTimersByTimeAsync(25_000)
    answer({ ok: true, results: [], revision: 3 })
    await h.runner.idle()
    expect(h.replies).toMatchObject([{ ok: true, result: { applied: true, batchId: "b_1" } }])
    expect(h.stacks.top("cutter")).toEqual({ batchId: "b_1", label: "Trim intro" })
  })

  it("never sends the same batch twice", async () => {
    const h = harness()
    await h.answer("apply", APPLY)
    expect(await h.answer("apply", APPLY)).toMatchObject({ ok: false, error: { code: "batch_already_sent" } })
    expect(h.link.applyOps).toHaveBeenCalledTimes(1)
  })

  it("a batch that places a file still being added is refused, so the editor's queue is never held", async () => {
    const importing = new Set(["agent-media-1"])
    const h = harness({ importing })
    const reply = await h.answer("apply", { ...APPLY, ops: [{ op: "placeMedia", ref: "agent-media-1", from: 0 }] })
    expect(reply).toMatchObject({ ok: false, error: { code: "media_still_importing" } })
    expect(h.link.applyOps).not.toHaveBeenCalled()
  })
})

describe("undo", () => {
  const UNDO = (batchId: string) => ({ agent: "cutter", batchId })
  /** The editor's ten newest history entries, as its timeline lists them. */
  const history = (h: ReturnType<typeof harness>, batches: ReadonlyArray<Record<string, unknown>>) =>
    h.link.readTimeline.mockResolvedValueOnce({ revision: 9, timeline: {}, recentBatches: batches })
  const filler = Array.from({ length: 10 }, (_, i) => ({ label: `Edit ${i}` }))

  it("undoes exactly the batch the command names, by its id, and forgets it", async () => {
    const h = harness()
    h.stacks.push("cutter", { batchId: "b_1", label: "Trim intro" })
    h.stacks.push("cutter", { batchId: "b_2", label: "Add title" })
    const reply = await h.answer("undo", UNDO("b_1"))
    expect(h.link.undoBatch).toHaveBeenCalledWith("b_1", expect.anything())
    expect(reply).toMatchObject({ ok: true, result: { undone: true, batchId: "b_1", label: "Trim intro", revision: 9 } })
    expect(h.stacks.top("cutter")?.batchId).toBe("b_2")
  })

  it("asks the editor even for a batch this tab does not know (a reloaded panel)", async () => {
    const h = harness()
    expect(await h.answer("undo", UNDO("b_7"))).toMatchObject({ ok: true, result: { undone: true, batchId: "b_7", label: null } })
    expect(h.link.undoBatch).toHaveBeenCalledWith("b_7", expect.anything())
  })

  it("an undo without the batch id it means is refused, never guessed", async () => {
    const h = harness()
    h.stacks.push("cutter", { batchId: "b_1", label: "Trim intro" })
    expect(await h.answer("undo", { agent: "cutter" })).toMatchObject({ ok: false, error: { code: "invalid_command" } })
    expect(h.link.undoBatch).not.toHaveBeenCalled()
  })

  it("an empty history: the batch is not found", async () => {
    const h = harness()
    h.link.undoBatch.mockResolvedValueOnce({ undone: false, reason: "nothing_to_undo" })
    expect(await h.answer("undo", UNDO("b_1"))).toMatchObject({ ok: false, error: { code: "batch_not_found", details: { batchId: "b_1" } } })
  })

  it("a batch still in the history under a newer change: not the newest, naming that change, and nothing is undone", async () => {
    const h = harness()
    h.stacks.push("cutter", { batchId: "b_2", label: "Add title" })
    h.link.undoBatch.mockResolvedValueOnce({ undone: false, reason: "not_on_top", top: { label: "Move clip" } })
    history(h, [{ label: "Add title", batchId: "b_2", agent: "cutter" }, { label: "Move clip" }])
    expect(await h.answer("undo", UNDO("b_2"))).toMatchObject({
      ok: false,
      error: { code: "not_newest", details: { top: { label: "Move clip", by: "the person" }, batchId: "b_2", label: "Add title" } },
    })
    h.link.undoBatch.mockResolvedValueOnce({ undone: false, reason: "not_on_top", top: { label: "Grade", agent: "colorist", batchId: "b_7" } })
    history(h, [{ label: "Add title", batchId: "b_2", agent: "cutter" }, { label: "Grade", batchId: "b_7", agent: "colorist" }])
    expect(await h.answer("undo", UNDO("b_2"))).toMatchObject({ error: { code: "not_newest", details: { top: { label: "Grade", by: "agent colorist", agent: "colorist" } } } })
    expect(h.stacks.top("cutter")?.batchId).toBe("b_2")
  })

  it("a batch gone from a history the editor listed whole (undone in the editor): not found, and forgotten", async () => {
    const h = harness()
    h.stacks.push("cutter", { batchId: "b_2", label: "Add title" })
    h.link.undoBatch.mockResolvedValueOnce({ undone: false, reason: "not_on_top", top: { label: "Move clip" } })
    history(h, [{ label: "Move clip" }])
    const reply = await h.answer("undo", UNDO("b_2"))
    expect(reply).toMatchObject({ ok: false, error: { code: "batch_not_found" } })
    expect(reply?.error?.message).toContain("Add title")
    expect(h.stacks.top("cutter")).toBeUndefined()
  })

  it("a batch applied from this tab before the named one is on top: the named one is gone", async () => {
    const h = harness()
    await h.answer("apply", { ...APPLY, batchId: "b_1", label: "Trim intro" })
    await h.answer("apply", { ...APPLY, batchId: "b_2", label: "Add title" })
    h.link.undoBatch.mockResolvedValueOnce({ undone: false, reason: "not_on_top", top: { label: "Trim intro", agent: "cutter", batchId: "b_1" } })
    history(h, filler)
    expect(await h.answer("undo", UNDO("b_2"))).toMatchObject({ ok: false, error: { code: "batch_not_found" } })
    expect(h.stacks.top("cutter")?.batchId).toBe("b_1")
  })

  it("a batch this tab undid, redone in the editor and now deeper than the ten listed entries, is not the newest: it cannot be proved gone", async () => {
    const h = harness()
    h.stacks.push("cutter", { batchId: "b_2", label: "Add title" })
    expect(await h.answer("undo", UNDO("b_2"))).toMatchObject({ ok: true })
    // The person redid it, then made ten more changes on top.
    h.link.undoBatch.mockResolvedValueOnce({ undone: false, reason: "not_on_top", top: { label: "Edit 9" } })
    history(h, filler)
    expect(await h.answer("undo", UNDO("b_2"))).toMatchObject({ ok: false, error: { code: "not_newest", details: { batchId: "b_2", inRecentHistory: false } } })
    expect(h.link.undoBatch).toHaveBeenCalledTimes(2)
  })

  it("a batch this tab undid is found gone once the editor lists its whole history without it", async () => {
    const h = harness()
    h.stacks.push("cutter", { batchId: "b_2", label: "Add title" })
    expect(await h.answer("undo", UNDO("b_2"))).toMatchObject({ ok: true })
    h.link.undoBatch.mockResolvedValueOnce({ undone: false, reason: "not_on_top", top: { label: "Edit 1" } })
    history(h, filler.slice(0, 3))
    expect(await h.answer("undo", UNDO("b_2"))).toMatchObject({ ok: false, error: { code: "batch_not_found" } })
  })

  it("a batch it cannot prove gone (past the ten entries the editor lists) is reported as not the newest", async () => {
    const h = harness()
    h.link.undoBatch.mockResolvedValueOnce({ undone: false, reason: "not_on_top", top: { label: "Edit 9" } })
    history(h, filler)
    expect(await h.answer("undo", UNDO("b_old"))).toMatchObject({ ok: false, error: { code: "not_newest", details: { inRecentHistory: false } } })
  })

  it("an undo the editor never answered is not answered; asked again, the editor undoes it only if it is still on top", async () => {
    const h = harness()
    h.stacks.push("cutter", { batchId: "b_2", label: "Add title" })
    h.link.undoBatch.mockRejectedValueOnce(new EditorLinkError("no-answer"))
    expect(await h.answer("undo", UNDO("b_2"))).toBeUndefined()
    expect(h.stacks.top("cutter")?.batchId).toBe("b_2")
    // It went through after all: the second ask finds it gone.
    h.link.undoBatch.mockResolvedValueOnce({ undone: false, reason: "nothing_to_undo" })
    expect(await h.answer("undo", UNDO("b_2"))).toMatchObject({ ok: false, error: { code: "batch_not_found" } })
    expect(h.link.undoBatch.mock.calls.map(([id]) => id)).toEqual(["b_2", "b_2"])
  })
})

describe("the agent a command is filed under", () => {
  it("an id that is not an agent's is refused before anything is done, on every command that names one", async () => {
    const h = harness()
    for (const [kind, args] of [
      ["apply", { label: "Trim", ops: [{ op: "remove" }], expectRevision: 7, batchId: "b_1" }],
      ["undo", { batchId: "b_1" }],
      ["add_media", { items: [], label: "Add", requestId: "add_1" }],
      ["show", { at: { itemId: "v1" } }],
    ] as const) {
      for (const agent of ["Trimmer", "trim mer", "-x", "", "a".repeat(41), 7]) {
        expect(await h.answer(kind, { ...args, agent })).toMatchObject({ ok: false, error: { code: "invalid_command" } })
      }
    }
    expect(h.link.applyOps).not.toHaveBeenCalled()
    expect(h.link.undoBatch).not.toHaveBeenCalled()
    expect(h.link.importFiles).not.toHaveBeenCalled()
  })

  it("the default agent, an outside agent's id and a command that names none still run", async () => {
    const h = harness()
    expect(await h.answer("apply", { label: "Trim", ops: [{ op: "remove" }], expectRevision: 7, batchId: "b_1" })).toMatchObject({ ok: true })
    expect(await h.answer("apply", { label: "Trim", ops: [{ op: "remove" }], expectRevision: 8, batchId: "b_2", agent: "agent" })).toMatchObject({ ok: true })
    expect(await h.answer("apply", { label: "Trim", ops: [{ op: "remove" }], expectRevision: 9, batchId: "b_3", agent: "trimmer-2" })).toMatchObject({ ok: true })
    expect(await h.answer("timeline", { withOperations: false })).toMatchObject({ ok: true })
    expect(h.stacks.agents()).toEqual(["agent", "trimmer-2"])
  })
})
