import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createEditorLink, EditorLinkError } from "../editor-link"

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
