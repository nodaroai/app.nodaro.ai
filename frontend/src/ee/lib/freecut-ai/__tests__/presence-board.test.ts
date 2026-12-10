import { describe, expect, it, vi } from "vitest"
import type { EditorLink, PresenceCursor, PresenceHighlight } from "../editor-link"
import { createPresenceBoard, withPresenceLayer, type PresenceBoardOptions } from "../presence-board"
import { restingCrew } from "../run/show"
import type { AgentId } from "../abilities"

/**
 * One writer of the editor's presence in the framed panel: the panel's own run
 * and an agent session each keep a layer, and every post is the two merged.
 * With one layer, what is posted is exactly that layer's own picture.
 */
const NAMES = Object.fromEntries(["lead", "cutter", "captions", "sound", "broll", "picture", "color", "framer", "director"].map((a) => [a, a.toUpperCase()])) as Record<AgentId, string>

type Post = { readonly cursors: readonly PresenceCursor[]; readonly highlights: readonly PresenceHighlight[] }

function board(options: PresenceBoardOptions = {}) {
  const posts: Post[] = []
  const sink = vi.fn((cursors: readonly PresenceCursor[], highlights: readonly PresenceHighlight[], _options?: { readonly notesUnlogged?: boolean }) => {
    posts.push({ cursors, highlights })
  })
  return { board: createPresenceBoard(sink, options), posts, sink }
}

const cursor = (id: string, extra: Partial<PresenceCursor> = {}): PresenceCursor => ({ id, name: id, color: "#2dd4bf", target: "lane.video", ...extra })
const highlight = (id: string): PresenceHighlight => ({ id, color: "#2dd4bf", item: id })

describe("presence board", () => {
  it("with one layer, posts are byte-identical to the layer's own", () => {
    const b = board()
    const resting = restingCrew(NAMES)
    const working = [cursor("cutter", { item: "v1", target: undefined }), cursor("captions#station", { mood: "waiting" })]
    const marks = [highlight("cut-1")]
    b.board.setRun(resting, [])
    b.board.setRun(working, marks)
    b.board.setRun(working, marks)
    b.board.setRun([], [])
    expect(b.posts).toHaveLength(4)
    expect(b.posts[0]!.cursors).toBe(resting)
    expect(b.posts[1]!.cursors).toBe(working)
    expect(b.posts[1]!.highlights).toBe(marks)
    // Every write of the run is posted, as the run's own posts always were, even when it repeats itself.
    expect(b.posts[2]).toEqual(b.posts[1])
    expect(b.posts[3]).toEqual({ cursors: [], highlights: [] })
  })

  it("an agent layer that stays empty posts nothing", () => {
    const b = board()
    b.board.setRun(restingCrew(NAMES), [])
    b.board.setAgent([], [], false)
    b.board.setAgent([], [], false)
    b.board.clearAgent()
    expect(b.posts).toHaveLength(1)
  })

  it("an agent write is posted only when its picture changes", () => {
    const b = board()
    const mine = [cursor("agent:researcher", { mood: "waiting" })]
    b.board.setAgent(mine, [], true)
    b.board.setAgent([cursor("agent:researcher", { mood: "waiting" })], [], true)
    expect(b.posts).toHaveLength(1)
    b.board.setAgent([cursor("agent:researcher", { mood: "working" })], [], true)
    expect(b.posts).toHaveLength(2)
  })

  it("a resting-crew post while an agent cursor shows keeps the agent cursor", () => {
    const b = board()
    b.board.setAgent([cursor("agent:researcher", { item: "v2", target: undefined })], [], false)
    b.board.setRun(restingCrew(NAMES), [])
    const last = b.posts.at(-1)!
    expect(last.cursors.map((c) => c.id)).toEqual([...restingCrew(NAMES).map((c) => c.id), "agent:researcher"])
  })

  it("an agent show while the run shows keeps both", () => {
    const b = board()
    b.board.setRun([cursor("cutter", { item: "v1", target: undefined })], [highlight("cut-1")])
    b.board.setAgent([cursor("agent:trimmer", { gesture: { kind: "click" } })], [highlight("agent:trimmer:h0")], true)
    const last = b.posts.at(-1)!
    expect(last.cursors.map((c) => c.id)).toEqual(["cutter", "agent:trimmer"])
    expect(last.highlights.map((h) => h.id)).toEqual(["cut-1", "agent:trimmer:h0"])
  })

  it("over 24 cursors keeps needs-you, then working, first", () => {
    const b = board()
    const run = [
      ...Array.from({ length: 12 }, (_, i) => cursor(`r${i}#station`, { mood: "waiting" })),
      cursor("lead", { mood: "needs-you" }),
      ...Array.from({ length: 6 }, (_, i) => cursor(`w${i}`, { item: `v${i}`, target: undefined })),
    ]
    const agent = [
      ...Array.from({ length: 8 }, (_, i) => cursor(`agent:a${i}`, { mood: "waiting" })),
      cursor("agent:busy", { mood: "working" }),
    ]
    b.board.setRun(run, [])
    b.board.setAgent(agent, [], false)
    const kept = b.posts.at(-1)!.cursors.map((c) => c.id)
    expect(kept).toHaveLength(24)
    expect(kept).toContain("lead")
    expect(kept).toContain("agent:busy")
    for (let i = 0; i < 6; i += 1) expect(kept).toContain(`w${i}`)
    // Then the agents at rest, before the run's waiting ones.
    for (let i = 0; i < 8; i += 1) expect(kept).toContain(`agent:a${i}`)
    expect(kept.filter((id) => id.startsWith("r"))).toHaveLength(24 - 1 - 1 - 6 - 8)
    // Kept in each layer's own order: the run's, then the agent session's.
    expect(kept.indexOf("lead")).toBeLessThan(kept.indexOf("agent:a0"))
  })

  it("highlights keep the newest 64, agent highlights at most 24", () => {
    const b = board()
    const run = Array.from({ length: 70 }, (_, i) => highlight(`run-${i}`))
    const agent = Array.from({ length: 30 }, (_, i) => highlight(`agent:a:h${i}`))
    b.board.setRun([cursor("cutter")], run)
    b.board.setAgent([cursor("agent:a")], agent, false)
    const ids = b.posts.at(-1)!.highlights.map((h) => h.id)
    expect(ids).toHaveLength(64)
    expect(ids.filter((id) => id.startsWith("agent:"))).toEqual(agent.slice(-24).map((h) => h.id))
    expect(ids.filter((id) => id.startsWith("run-"))).toEqual(run.slice(-40).map((h) => h.id))
  })

  it("clearing a layer posts the others at once", () => {
    const b = board()
    const run = [cursor("cutter", { item: "v1", target: undefined })]
    b.board.setRun(run, [])
    b.board.setAgent([cursor("agent:a")], [highlight("agent:a:h0")], true)
    b.board.clearAgent()
    expect(b.posts.at(-1)).toEqual({ cursors: run, highlights: [] })
  })

  it("the resting built-ins step aside while a declared crew is present and the run is idle", () => {
    const b = board()
    b.board.setRun(restingCrew(NAMES), [])
    b.board.setAgent([cursor("agent:researcher", { mood: "waiting" })], [], true)
    expect(b.posts.at(-1)!.cursors.map((c) => c.id)).toEqual(["agent:researcher"])
    // A resting post again (the panel's effect, or a run's end) still leaves them aside.
    b.board.setRun(restingCrew(NAMES), [])
    expect(b.posts.at(-1)!.cursors.map((c) => c.id)).toEqual(["agent:researcher"])
  })

  it("an agent with a cursor but no declared crew leaves the resting built-ins in place", () => {
    const b = board()
    b.board.setRun(restingCrew(NAMES), [])
    b.board.setAgent([cursor("agent:helper", { item: "v1", target: undefined })], [], false)
    expect(b.posts.at(-1)!.cursors).toHaveLength(9)
  })

  it("the resting built-ins return when the run starts", () => {
    const b = board()
    b.board.setRun(restingCrew(NAMES), [])
    b.board.setAgent([cursor("agent:researcher", { mood: "waiting" })], [], true)
    // A run's first picture can be its crew waiting at their stations: it is a run, not the idle crew.
    const waiting = [cursor("cutter#station", { mood: "waiting" }), cursor("captions#station", { mood: "waiting" })]
    b.board.setRun(waiting, [])
    expect(b.posts.at(-1)!.cursors.map((c) => c.id)).toEqual(["cutter#station", "captions#station", "agent:researcher"])
  })

  it("the resting built-ins return when the session ends", () => {
    const b = board()
    const resting = restingCrew(NAMES)
    b.board.setRun(resting, [])
    b.board.setAgent([cursor("agent:researcher", { mood: "waiting" })], [], true)
    b.board.clearAgent()
    expect(b.posts.at(-1)!.cursors).toBe(resting)
  })

  it("an editor that has closed is not an error for the writer", () => {
    const posts: unknown[] = []
    const b = createPresenceBoard(() => {
      posts.push(1)
      throw new Error("closed")
    })
    expect(() => b.setRun([cursor("cutter")], [])).not.toThrow()
    expect(() => b.setAgent([cursor("agent:a")], [], true)).not.toThrow()
    expect(posts).toHaveLength(2)
  })

  it("a run link writes its layer and keeps the rest of the link", () => {
    const b = board()
    const presence = vi.fn()
    const link = { presence, getTimeline: vi.fn(), dispose: vi.fn() } as unknown as EditorLink
    const layered = withPresenceLayer(link, b.board)
    const resting = restingCrew(NAMES)
    layered.presence(resting)
    expect(presence).not.toHaveBeenCalled()
    expect(b.posts).toEqual([{ cursors: resting, highlights: [] }])
    layered.dispose()
    expect(link.dispose).toHaveBeenCalled()
  })

  it("an agent layer alone is held to a post's caps", () => {
    const b = board()
    b.board.setAgent(
      Array.from({ length: 100 }, (_, i) => cursor(`agent:a${i}`)),
      Array.from({ length: 100 }, (_, i) => highlight(`agent:a${i}:h0`)),
      true,
    )
    expect(b.posts.at(-1)!.cursors).toHaveLength(24)
    expect(b.posts.at(-1)!.highlights).toHaveLength(24)
    expect(b.posts.at(-1)!.highlights.at(-1)!.id).toBe("agent:a99:h0")
  })
})

describe("notes the editor never logs", () => {
  const flags = (b: ReturnType<typeof board>) => b.sink.mock.calls.map((call) => call[2]?.notesUnlogged === true)

  it("an editor that takes notesUnlogged is sent it on every post once an agent session drew, for the rest of the page", () => {
    const b = board({ notesUnlogged: () => true })
    b.board.setRun(restingCrew(NAMES), [])
    b.board.setAgent([cursor("agent:researcher", { note: "This take" })], [], true)
    b.board.setRun([cursor("cutter")], [])
    b.board.clearAgent()
    b.board.setRun(restingCrew(NAMES), [])
    expect(flags(b)).toEqual([false, true, true, true, true])
  })

  it("an older editor is never sent it", () => {
    const b = board({ notesUnlogged: () => false })
    b.board.setAgent([cursor("agent:researcher", { note: "This take" })], [], true)
    b.board.setRun([cursor("cutter")], [])
    expect(flags(b)).toEqual([false, false])
  })

  it("a page whose agent session never drew is never sent it", () => {
    const b = board({ notesUnlogged: () => true })
    b.board.setAgent([], [], false)
    b.board.setRun(restingCrew(NAMES), [])
    b.board.clearAgent()
    expect(flags(b)).toEqual([false])
  })

  it("a note may be drawn at once for an editor that takes notesUnlogged, else once a line went to the log", () => {
    expect(board({ notesUnlogged: () => true }).board.notesShown()).toBe(true)
    const older = board({ notesUnlogged: () => false })
    expect(older.board.notesShown()).toBe(false)
    older.board.wroteLines([{ agent: "  ", color: "#ffffff", text: "x" }, { agent: "Cutter", color: "#ffffff", text: "   " }])
    expect(older.board.notesShown()).toBe(false)
    older.board.wroteLines([{ agent: "Cutter", color: "#ff7a5c", text: "Cut the pauses" }])
    expect(older.board.notesShown()).toBe(true)
  })

  it("tells whoever waits for it, once, when the first line went to the log", () => {
    const b = board({ notesUnlogged: () => false })
    const waiting = vi.fn()
    const gone = vi.fn()
    b.board.watchNotes(waiting)
    b.board.watchNotes(gone)()
    b.board.wroteLines([{ agent: "Cutter", color: "#ff7a5c", text: "Cut the pauses" }])
    b.board.wroteLines([{ agent: "Cutter", color: "#ff7a5c", text: "Cut more" }])
    expect(waiting).toHaveBeenCalledTimes(1)
    expect(gone).not.toHaveBeenCalled()
  })

  it("the run's own log lines count, once the editor took them", () => {
    const b = board({ notesUnlogged: () => false })
    const activity = vi.fn()
    const link = { presence: vi.fn(), activity, dispose: vi.fn() } as unknown as EditorLink
    withPresenceLayer(link, b.board).activity!([{ agent: "Cutter", color: "#ff7a5c", text: "Cut the pauses" }])
    expect(activity).toHaveBeenCalledTimes(1)
    expect(b.board.notesShown()).toBe(true)
  })
})
