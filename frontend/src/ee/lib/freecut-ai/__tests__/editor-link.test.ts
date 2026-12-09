import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createEditorLink, EditorLinkError, withOwnBatches } from "../editor-link"

/**
 * The line to the editor, as an agent session uses it: the editor's own
 * requests with the fields a parent that runs agents adds, each answer matched
 * by its request id, and a time limit per request.
 */
const ORIGIN = "https://tools.nodaro.ai"
let frame: { postMessage: ReturnType<typeof vi.fn> }
let link: ReturnType<typeof createEditorLink>

const sent = (index = -1) => {
  const call = frame.postMessage.mock.calls.at(index)!
  return { message: call[0] as { type: string; payload: Record<string, unknown> }, origin: call[1] as string, transfer: call[2] as unknown[] }
}
function answer(type: string, payload: Record<string, unknown>, { source = frame as unknown, origin = ORIGIN } = {}) {
  const event = new MessageEvent("message", { data: { type, payload }, origin })
  Object.defineProperty(event, "source", { value: source })
  window.dispatchEvent(event)
}

beforeEach(() => {
  frame = { postMessage: vi.fn() }
  link = createEditorLink(() => frame as unknown as Window, ORIGIN)
})
afterEach(() => {
  link.dispose()
  vi.useRealTimers()
})

describe("editor link: an agent session's requests", () => {
  it("reads the timeline with its revision, recent batches and, when asked, the operations", async () => {
    const reading = link.readTimeline({ withOperations: true })
    const { message } = sent()
    expect(message).toMatchObject({ type: "NODARO_GET_TIMELINE", payload: { withOperations: true } })
    answer("FREECUT_TIMELINE", { requestId: message.payload.requestId, timeline: { fps: 30 }, revision: 41, recentBatches: [] })
    await expect(reading).resolves.toMatchObject({ timeline: { fps: 30 }, revision: 41, recentBatches: [] })
  })

  it("applies a batch with its expected revision, batch id and agent", async () => {
    const applying = link.applyOps("Trim", [{ op: "removeItems", ids: ["a"] }], { expectRevision: 41, batchId: "b_1", agent: "cutter" })
    const { message } = sent()
    expect(message.payload).toMatchObject({ label: "Trim", expectRevision: 41, batchId: "b_1", agent: "cutter" })
    expect(message.payload).not.toHaveProperty("history")
    answer("FREECUT_OPS_RESULT", { requestId: message.payload.requestId, ok: true, results: [{}], revision: 42 })
    await expect(applying).resolves.toMatchObject({ ok: true, revision: 42 })
  })

  it("an edit without the agent fields is sent exactly as before", () => {
    void link.applyOps("Trim", [{ op: "removeItems", ids: ["a"] }]).catch(() => undefined)
    expect(Object.keys(sent().message.payload).sort()).toEqual(["label", "ops", "requestId"])
  })

  it("undoes one batch by its id", async () => {
    const undoing = link.undoBatch("b_1")
    const { message } = sent()
    expect(message).toMatchObject({ type: "NODARO_UNDO_EDIT", payload: { batchId: "b_1" } })
    expect(message.payload).not.toHaveProperty("label")
    answer("FREECUT_UNDO_RESULT", { requestId: message.payload.requestId, undone: false, reason: "not_on_top", top: { label: "Mine" }, revision: 43 })
    await expect(undoing).resolves.toMatchObject({ undone: false, reason: "not_on_top", top: { label: "Mine" } })
  })

  it("imports files with their refs and sources, hands the bytes over, and waits for the import's answer", async () => {
    const buffer = new ArrayBuffer(8)
    const importing = link.importFiles([{ ref: "r1", name: "a.png", type: "image/png", buffer, source: { assetUrl: "https://cdn.nodaro.ai/a.png", assetId: "as1" } }])
    const { message, transfer } = sent()
    expect(message.type).toBe("NODARO_IMPORT_FILES")
    expect(message.payload.files).toEqual([{ ref: "r1", name: "a.png", type: "image/png", size: 8, buffer, source: { assetUrl: "https://cdn.nodaro.ai/a.png", assetId: "as1" } }])
    expect(transfer).toEqual([buffer])
    answer("FREECUT_IMPORT_RESULT", { requestId: message.payload.requestId, imported: [{ ref: "r1", mediaId: "m1" }], failed: [] })
    await expect(importing).resolves.toMatchObject({ imported: [{ ref: "r1", mediaId: "m1" }] })
  })

  it("hands an editor that keeps the deadline the time to commit by, on an edit and an undo", () => {
    void link.applyOps("Trim", [{ op: "removeItems", ids: ["a"] }], { batchId: "b_1", agent: "cutter", commitBy: 1_700_000_025_000 }).catch(() => undefined)
    expect(sent().message.payload).toMatchObject({ batchId: "b_1", commitBy: 1_700_000_025_000 })
    void link.undoBatch("b_1", { commitBy: 1_700_000_010_000 }).catch(() => undefined)
    expect(sent().message.payload).toEqual({ batchId: "b_1", commitBy: 1_700_000_010_000, requestId: expect.any(String) })
    void link.undoBatch("b_2").catch(() => undefined)
    expect(sent().message.payload).not.toHaveProperty("commitBy")
  })

  it("an import stopped before it is sent hands nothing over; one stopped while waiting stops waiting", async () => {
    const stopped = new AbortController()
    stopped.abort()
    const buffer = new ArrayBuffer(8)
    await expect(link.importFiles([{ ref: "r1", name: "a.png", type: "image/png", buffer }], { signal: stopped.signal })).rejects.toEqual(new EditorLinkError("stopped"))
    expect(frame.postMessage).not.toHaveBeenCalled()
    expect(buffer.byteLength).toBe(8)
    const stopping = new AbortController()
    const importing = link.importFiles([{ ref: "r2", name: "b.png", type: "image/png", buffer: new ArrayBuffer(4) }], { signal: stopping.signal })
    const { message } = sent()
    stopping.abort()
    await expect(importing).rejects.toEqual(new EditorLinkError("stopped"))
    // Its answer arriving later is ignored.
    answer("FREECUT_IMPORT_RESULT", { requestId: message.payload.requestId, imported: [], failed: [] })
  })

  it("asks for frames", async () => {
    const rendering = link.renderFrames([1, 5], 480)
    const { message } = sent()
    expect(message).toMatchObject({ type: "NODARO_RENDER_FRAMES", payload: { seconds: [1, 5], width: 480 } })
    answer("FREECUT_FRAMES", { requestId: message.payload.requestId, ok: true, revision: 3, frames: [] })
    await expect(rendering).resolves.toMatchObject({ ok: true, revision: 3 })
  })

  it("gives up on a request after its own time limit", async () => {
    vi.useFakeTimers()
    const reading = link.readTimeline({ withOperations: false, timeoutMs: 2_000 })
    const settled = expect(reading).rejects.toEqual(new EditorLinkError("no-answer"))
    vi.advanceTimersByTime(2_001)
    await settled
  })

  it("takes answers only from the editor's frame on its origin", async () => {
    vi.useFakeTimers()
    const reading = link.readTimeline({ withOperations: false, timeoutMs: 1_000 })
    const { message } = sent()
    answer("FREECUT_TIMELINE", { requestId: message.payload.requestId, timeline: {} }, { origin: "https://evil.example" })
    answer("FREECUT_TIMELINE", { requestId: message.payload.requestId, timeline: {} }, { source: { other: true } })
    const settled = expect(reading).rejects.toBeInstanceOf(EditorLinkError)
    vi.advanceTimersByTime(1_001)
    await settled
  })
})

describe("editor link: the panel's own edits", () => {
  const BATCH_UNDO = ["edit-ops", "agent-session"]

  it("an undo by label is sent exactly as before", () => {
    void link.undoEdit("Captions").catch(() => undefined)
    expect(sent().message).toEqual({ type: "NODARO_UNDO_EDIT", payload: { label: "Captions", requestId: expect.any(String) } })
  })

  it("an undo by batch id names the batch, and its label for an editor that undoes by label only", async () => {
    const undoing = link.undoEdit("Captions", "p_1")
    const { message } = sent()
    expect(message).toEqual({ type: "NODARO_UNDO_EDIT", payload: { label: "Captions", batchId: "p_1", requestId: expect.any(String) } })
    answer("FREECUT_UNDO_RESULT", { requestId: message.payload.requestId, undone: false, reason: "not_on_top", top: { label: "Captions", batchId: "b_1", agent: "captions" } })
    await expect(undoing).resolves.toMatchObject({ undone: false })
  })

  it("with an editor that undoes by batch id, each edit with an undo entry goes under a new batch id of its own, which the answer names", async () => {
    const own = withOwnBatches(link, BATCH_UNDO)
    const first = own.applyOps("Captions", [{ op: "addTranscriptCaptions" }])
    const firstSent = sent().message
    answer("FREECUT_OPS_RESULT", { requestId: firstSent.payload.requestId, ok: true, recorded: true, revision: 2 })
    const second = own.applyOps("Captions", [{ op: "addTranscriptCaptions" }])
    const secondSent = sent().message
    answer("FREECUT_OPS_RESULT", { requestId: secondSent.payload.requestId, ok: true, recorded: true, revision: 3 })
    const ids = [firstSent.payload.batchId, secondSent.payload.batchId]
    // Never an agent's batch: an agent session's undo names only the batch ids the server made (`b_`).
    for (const id of ids) expect(id).toMatch(/^p_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(ids[0]).not.toBe(ids[1])
    expect(firstSent.payload).not.toHaveProperty("agent")
    await expect(first).resolves.toMatchObject({ ok: true, batchId: ids[0] })
    await expect(second).resolves.toMatchObject({ ok: true, batchId: ids[1] })
  })

  it("reads the timeline an edit under its batch id leaves as the editor's timeline answer reports it: as long as its items reach", async () => {
    const own = withOwnBatches(link, BATCH_UNDO)
    const applying = own.applyOps("Captions", [{ op: "addTranscriptCaptions" }])
    const { message } = sent()
    // An edit with a batch id is answered the timeline agents read: a layer composition reports the length it was given.
    const items = [{ id: "a", from: 0, durationInFrames: 120 }, { id: "b", from: 90, durationInFrames: 210 }]
    answer("FREECUT_OPS_RESULT", { requestId: message.payload.requestId, ok: true, recorded: true, revision: 2, timeline: { fps: 30, durationInFrames: 900, items } })
    expect((await applying).timeline).toEqual({ fps: 30, durationInFrames: 300, items })
  })

  it("an edit with no undo entry, or with a batch id already given, keeps what it was sent with", () => {
    const own = withOwnBatches(link, BATCH_UNDO)
    void own.applyOps("New tab", [{ op: "createSequence" }], { history: false }).catch(() => undefined)
    expect(sent().message.payload).not.toHaveProperty("batchId")
    void own.applyOps("Trim", [{ op: "removeItems", ids: ["a"] }], { batchId: "b_1", agent: "cutter" }).catch(() => undefined)
    expect(sent().message.payload).toMatchObject({ batchId: "b_1", agent: "cutter" })
  })

  it("with an editor that does not undo by batch id, the edits are sent exactly as before", async () => {
    const own = withOwnBatches(link, ["edit-ops"])
    const applying = own.applyOps("Captions", [{ op: "addTranscriptCaptions" }])
    const { message } = sent()
    expect(Object.keys(message.payload).sort()).toEqual(["label", "ops", "requestId"])
    answer("FREECUT_OPS_RESULT", { requestId: message.payload.requestId, ok: true, recorded: true })
    expect(await applying).not.toHaveProperty("batchId")
  })
})
