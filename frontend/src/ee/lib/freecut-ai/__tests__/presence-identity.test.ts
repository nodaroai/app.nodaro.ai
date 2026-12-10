import { describe, expect, it } from "vitest"
import { createEditorLink, presencePoster } from "../editor-link"
import { createPresenceBoard, withPresenceLayer } from "../presence-board"
import { boardFor, HOST, playRun, recorder } from "./presence-script"
import golden from "./fixtures/presence-before-board.json"

/**
 * What the framed panel posts to the editor while no agent session draws
 * anything is exactly what it posted before the presence board existed: the
 * same messages, to the same window and origin, in the same order. Driven
 * through the panel's real show and resting crew, with the whole
 * `postMessage` calls compared, to each other and to what the panel posted
 * for the same run before the board existed (`fixtures/presence-before-board.json`,
 * written by the code as it was then: same payloads, same order, the same
 * origin, nothing handed over).
 */
describe("presence with no agent session drawing", () => {
  it("posts through the board exactly what the panel's own link posted", () => {
    const before = recorder()
    playRun(createEditorLink(before.frame, HOST))

    const after = recorder()
    playRun(withPresenceLayer(createEditorLink(after.frame, HOST), boardFor(after.frame)))

    expect(before.calls().length).toBeGreaterThan(10)
    expect(JSON.parse(JSON.stringify(before.calls()))).toEqual(golden)
    expect(JSON.parse(JSON.stringify(after.calls()))).toEqual(golden)
    expect(JSON.stringify(after.calls())).toBe(JSON.stringify(golden))
    // The message a link posts, as it always was: the whole picture, to the editor's origin, nothing handed over.
    expect(before.calls()[0]).toEqual([{ type: "NODARO_PRESENCE", payload: { cursors: expect.any(Array), highlights: [] } }, HOST, []])
    expect(after.calls()).toEqual(before.calls())
    expect(JSON.stringify(after.calls())).toBe(JSON.stringify(before.calls()))
  })

  it("an agent layer that never draws changes nothing", () => {
    const before = recorder()
    playRun(createEditorLink(before.frame, HOST))

    const after = recorder()
    const board = boardFor(after.frame)
    board.setAgent([], [], false)
    playRun(withPresenceLayer(createEditorLink(after.frame, HOST), board))
    board.clearAgent()
    board.setAgent([], [], false)

    expect(after.calls()).toEqual(before.calls())
    expect(JSON.parse(JSON.stringify(after.calls()))).toEqual(golden)
  })

  it("an editor that takes notesUnlogged is not sent it while no agent session draws", () => {
    const after = recorder()
    const board = createPresenceBoard(presencePoster(after.frame, HOST), { notesUnlogged: () => true })
    playRun(withPresenceLayer(createEditorLink(after.frame, HOST), board))
    board.setAgent([], [], false)
    board.clearAgent()
    expect(JSON.parse(JSON.stringify(after.calls()))).toEqual(golden)
  })
})
