import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { PresenceCursor, PresenceHighlight } from "../../editor-link"
import { NEUTRAL_AGENT_COLOR, type CrewEntry } from "../../crew/crew-looks"
import { AGENT_COLORS } from "../../run/types"
import { createPresenceBoard } from "../../presence-board"
import { createSessionCrew, CREW_HIGHLIGHTS_MAX, DONE_MS, fairShare, UNDECLARED_MAX } from "../agent-crew"
import { browserClock } from "../agent-stream"

/**
 * An agent session's crew as the panel draws it in the editor: each declared
 * agent resting at its home in its own colour, moving and gesturing when its
 * agent shows something, with a mood that follows what it does, and any
 * agent it did not declare drawn neutral, never in a built-in agent's look.
 */
const TARGETS = ["edit-ops", "timeline-read", "playback", "presence", "agent-session", "presence-targets", "studio-layout"]
const CREW: CrewEntry[] = [
  { agent: "researcher", name: "Researcher", color: "#2dd4bf", role: "Finds the best takes", home: "lane.audio" },
  { agent: "trimmer", name: "Trimmer", color: "#eab308", role: null, home: "lane.video" },
]

function setup(capabilities: readonly string[] = TARGETS, notesShown?: () => boolean) {
  const pictures: Array<{ cursors: readonly PresenceCursor[]; highlights: readonly PresenceHighlight[]; crew: boolean }> = []
  const stage = {
    presence: vi.fn((cursors: readonly PresenceCursor[], highlights: readonly PresenceHighlight[], crew: boolean) => {
      pictures.push({ cursors, highlights, crew })
    }),
    activity: vi.fn(),
  }
  const onChange = vi.fn()
  const crew = createSessionCrew({ stage, clock: browserClock, capabilities: () => capabilities, outsideName: () => "Outside agent", onChange, ...(notesShown ? { notesShown } : {}) })
  const last = () => pictures.at(-1)!
  const cursorOf = (agent: string) => last().cursors.find((c) => c.id === `agent:${agent}`)
  return { crew, stage, pictures, last, cursorOf, onChange }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe("a session's crew in the editor", () => {
  it("pairing draws the crew resting at its homes, in its colours", () => {
    const s = setup()
    s.crew.declare(CREW)
    expect(s.last()).toEqual({
      cursors: [
        { id: "agent:researcher", name: "Researcher", color: "#2dd4bf", target: "lane.audio", mood: "waiting" },
        { id: "agent:trimmer", name: "Trimmer", color: "#eab308", target: "lane.video", mood: "waiting" },
      ],
      highlights: [],
      crew: true,
    })
  })

  it("every outside cursor id starts with agent:", () => {
    const s = setup()
    s.crew.declare(CREW)
    s.crew.draw("helper", { at: { item: "v1" }, highlights: [{ item: "v1" }] })
    s.crew.draw("researcher", { highlights: [{ trackId: "t1", from: 0, to: 30 }] })
    expect(s.last().cursors.map((c) => c.id)).toEqual(["agent:researcher", "agent:trimmer", "agent:helper"])
    expect(s.last().highlights.every((h) => h.id.startsWith("agent:"))).toBe(true)
  })

  it("an editor that cannot draw named places draws no homes, but still points at items", () => {
    const s = setup(["edit-ops", "timeline-read", "playback", "presence", "agent-session"])
    s.crew.declare(CREW)
    expect(s.last()).toEqual({ cursors: [], highlights: [], crew: true })
    s.crew.draw("researcher", { at: { item: "v2" }, gesture: { kind: "click", id: "g1" } })
    expect(s.cursorOf("researcher")).toEqual({ id: "agent:researcher", name: "Researcher", color: "#2dd4bf", item: "v2", mood: "waiting" })
  })

  it("a declaration that comes again unchanged draws nothing new", () => {
    const s = setup()
    s.crew.declare(CREW)
    s.crew.draw("researcher", { at: { item: "v2" } })
    const drawn = s.stage.presence.mock.calls.length
    s.crew.declare(CREW.map((entry) => ({ ...entry })))
    expect(s.stage.presence.mock.calls.length).toBe(drawn)
    expect(s.cursorOf("researcher")).toMatchObject({ item: "v2" })
  })

  it("a new declaration keeps what agents still declared are doing, and drops the others", () => {
    const s = setup()
    s.crew.declare(CREW)
    s.crew.draw("researcher", { at: { item: "v2" }, note: "This one" })
    s.crew.draw("helper", { at: { item: "v3" } })
    s.crew.declare([CREW[0]!])
    expect(s.last().cursors.map((c) => c.id)).toEqual(["agent:researcher"])
    expect(s.cursorOf("researcher")).toMatchObject({ item: "v2", note: "This one" })
    s.crew.declare([])
    expect(s.last()).toEqual({ cursors: [], highlights: [], crew: false })
  })

  it("an agent that is not declared is drawn neutral once it shows, never in a built-in look", () => {
    const s = setup()
    s.crew.declare(CREW)
    s.crew.draw("cutterish", { mood: "working" })
    const cursor = s.cursorOf("cutterish")!
    expect(cursor).toMatchObject({ name: "Outside agent", color: NEUTRAL_AGENT_COLOR, target: "lane.video" })
    expect(Object.values(AGENT_COLORS)).not.toContain(cursor.color)
  })

  it("an agent that never shows is never drawn", () => {
    const s = setup()
    s.crew.started("agent")
    s.crew.finished("agent", { kind: "apply", edited: true })
    expect(s.pictures.every((p) => p.cursors.length === 0 && p.highlights.length === 0 && !p.crew)).toBe(true)
  })
})

describe("moods", () => {
  it("a declared agent is working while its command runs, done for a moment after an edit lands, then waiting", async () => {
    const s = setup()
    s.crew.declare(CREW)
    s.crew.started("trimmer")
    expect(s.cursorOf("trimmer")!.mood).toBe("working")
    s.crew.finished("trimmer", { kind: "apply", edited: true })
    expect(s.cursorOf("trimmer")!.mood).toBe("done")
    await vi.advanceTimersByTimeAsync(DONE_MS)
    expect(s.cursorOf("trimmer")!.mood).toBe("waiting")
  })

  it("a command that changed nothing goes straight back to waiting", () => {
    const s = setup()
    s.crew.declare(CREW)
    s.crew.started("researcher")
    s.crew.finished("researcher", { kind: "apply", edited: false })
    expect(s.cursorOf("researcher")!.mood).toBe("waiting")
  })

  it("works while its gesture plays", async () => {
    const s = setup()
    s.crew.declare(CREW)
    s.crew.draw("researcher", { at: { item: "v2" }, gesture: { kind: "click", id: "g" }, gestureMs: 380 })
    expect(s.cursorOf("researcher")!.mood).toBe("working")
    await vi.advanceTimersByTimeAsync(380)
    expect(s.cursorOf("researcher")!.mood).toBe("waiting")
  })

  it("a mood the agent gave holds until its next show or command", () => {
    const s = setup()
    s.crew.declare(CREW)
    s.crew.started("researcher")
    s.crew.draw("researcher", { mood: "needs-you" })
    s.crew.finished("researcher", { kind: "show", edited: false })
    expect(s.cursorOf("researcher")!.mood).toBe("needs-you")
    s.crew.started("researcher")
    expect(s.cursorOf("researcher")!.mood).toBe("needs-you")
    s.crew.finished("researcher", { kind: "apply", edited: false })
    expect(s.cursorOf("researcher")!.mood).toBe("waiting")
    s.crew.draw("researcher", { mood: "done" })
    expect(s.cursorOf("researcher")!.mood).toBe("done")
    s.crew.draw("researcher", { note: "Next" })
    expect(s.cursorOf("researcher")!.mood).toBe("waiting")
  })
})

describe("what a show draws", () => {
  it("walks to the place it names, and says whether it moved", () => {
    const s = setup()
    s.crew.declare(CREW)
    expect(s.crew.draw("researcher", { at: { item: "v2" } })).toEqual({ moved: true })
    expect(s.crew.draw("researcher", { at: { item: "v2" } })).toEqual({ moved: false })
    expect(s.crew.draw("researcher", { note: "Here" })).toEqual({ moved: false })
    expect(s.crew.draw("trimmer", { at: { target: "lane.video" } })).toEqual({ moved: false })
  })

  it("each show replaces its gesture and note; highlights replace only this agent's", () => {
    const s = setup()
    s.crew.declare(CREW)
    s.crew.draw("researcher", { gesture: { kind: "click", id: "g1" }, note: "Look", highlights: [{ item: "v1" }, { item: "v2" }] })
    s.crew.draw("trimmer", { highlights: [{ trackId: "t1", from: 0, to: 48 }] })
    s.crew.draw("researcher", { highlights: [{ item: "v3" }] })
    expect(s.cursorOf("researcher")).not.toHaveProperty("gesture")
    expect(s.cursorOf("researcher")).not.toHaveProperty("note")
    expect(s.last().highlights).toEqual([
      { id: "agent:researcher:h0", color: "#2dd4bf", item: "v3" },
      { id: "agent:trimmer:h0", color: "#eab308", trackId: "t1", from: 0, to: 48 },
    ])
    s.crew.draw("trimmer", { highlights: [] })
    expect(s.last().highlights.map((h) => h.id)).toEqual(["agent:researcher:h0"])
  })

  it("say is one line in the editor's log, in the agent's name and colour, and on its card", () => {
    const s = setup()
    s.crew.declare(CREW)
    s.crew.say("researcher", "This take has the best light")
    s.crew.say("helper", "Hello")
    expect(s.stage.activity.mock.calls).toEqual([
      [[{ agent: "Researcher", color: "#2dd4bf", text: "This take has the best light" }]],
      [[{ agent: "Outside agent", color: NEUTRAL_AGENT_COLOR, text: "Hello" }]],
    ])
    expect(s.crew.cards()[0]).toMatchObject({ agent: "researcher", said: "This take has the best light" })
  })

  it("the cards follow the mood, the last line and the last action, for declared agents only", () => {
    const s = setup()
    s.crew.declare(CREW)
    s.crew.started("trimmer")
    s.crew.acted("trimmer", { kind: "apply", label: "Trim the opening", agent: "trimmer" })
    s.crew.acted("helper", { kind: "apply", agent: "helper" })
    expect(s.crew.cards()).toEqual([
      { ...CREW[0], mood: "waiting", said: null, lastAction: null },
      { ...CREW[1], mood: "working", said: null, lastAction: { kind: "apply", label: "Trim the opening", agent: "trimmer" } },
    ])
    expect(s.onChange).toHaveBeenCalled()
  })

  it("clearing takes everything away at once", () => {
    const s = setup()
    s.crew.declare(CREW)
    s.crew.draw("helper", { at: { item: "v1" } })
    s.crew.clear()
    expect(s.last()).toEqual({ cursors: [], highlights: [], crew: false })
    expect(s.crew.cards()).toEqual([])
  })
})

describe("bounds, whatever the agent sends", () => {
  const marks = (n: number) => Array.from({ length: 8 }, (_, i) => ({ item: `v${n}-${i}` }))

  it("thousands of undeclared agents keep every post small and every draw cheap", () => {
    vi.useRealTimers()
    const s = setup()
    const posts: string[] = []
    const board = createPresenceBoard((cursors, highlights) => posts.push(JSON.stringify({ cursors, highlights })))
    const crew = createSessionCrew({
      stage: { presence: (cursors, highlights, declared) => board.setAgent(cursors, highlights, declared), activity: vi.fn() },
      clock: browserClock,
      capabilities: () => TARGETS,
      outsideName: () => "Outside agent",
      onChange: () => undefined,
    })
    crew.declare(CREW.concat(Array.from({ length: 6 }, (_, i) => ({ agent: `d${i}`, name: `D${i}`, color: "#3b82f6", role: null, home: "lane.text" as const }))))
    const show = (from: number, to: number) => {
      const started = performance.now()
      for (let n = from; n < to; n += 1) {
        crew.started(`a${n}`)
        crew.draw(`a${n}`, { at: { item: `v${n}` }, note: "Looking", highlights: marks(n) })
        crew.finished(`a${n}`, { kind: "show", edited: false })
        crew.say(`a${n}`, "Hello")
        crew.acted(`a${n}`, { kind: "show", agent: `a${n}` })
      }
      return performance.now() - started
    }
    const first = show(0, 500)
    show(500, 2_500)
    const last = show(2_500, 3_000)
    const pictures = posts.map((post) => JSON.parse(post) as { cursors: Array<{ id: string }>; highlights: unknown[] })
    expect(Math.max(...pictures.map((p) => p.cursors.length))).toBe(8 + UNDECLARED_MAX)
    expect(Math.max(...pictures.map((p) => p.highlights.length))).toBe(CREW_HIGHLIGHTS_MAX)
    expect(Math.max(...posts.map((post) => post.length))).toBeLessThan(6_000)
    // Only the newest four undeclared agents are drawn; the declared ones never go.
    expect(pictures.at(-1)!.cursors.map((c) => c.id).slice(8)).toEqual(["agent:a2996", "agent:a2997", "agent:a2998", "agent:a2999"])
    expect(crew.cards()).toHaveLength(8)
    // The last 500 agents cost what the first 500 did: nothing piles up (all of it piling up would cost about 11 times as much).
    expect(last).toBeLessThan(first * 3 + 250)
    expect(s.pictures).toEqual([])
  })

  it("every agent drawing highlights keeps its newest ones within the total", () => {
    const s = setup()
    s.crew.declare(CREW)
    s.crew.draw("researcher", { highlights: marks(0) })
    s.crew.draw("trimmer", { highlights: marks(1) })
    for (const agent of ["x", "y", "z"]) s.crew.draw(agent, { highlights: marks(agent.charCodeAt(0)) })
    const ids = s.last().highlights.map((h) => h.id)
    expect(ids).toHaveLength(CREW_HIGHLIGHTS_MAX)
    // 24 shared by five: 5, 5, 5, 5 and 4, each the newest of its own.
    expect(ids.filter((id) => id.startsWith("agent:researcher:"))).toEqual(["h3", "h4", "h5", "h6", "h7"].map((h) => `agent:researcher:${h}`))
    expect(ids.filter((id) => id.startsWith("agent:z:"))).toEqual(["h4", "h5", "h6", "h7"].map((h) => `agent:z:${h}`))
  })

  it("shares a budget one item at a time from each list's newest", () => {
    expect(fairShare([[1, 2, 3], [4], [5, 6, 7, 8]], 5)).toEqual([[2, 3], [4], [7, 8]])
    expect(fairShare([[1, 2], [3]], 10)).toEqual([[1, 2], [3]])
    expect(fairShare([[1, 2]], 0)).toEqual([[]])
  })

  it("an undeclared agent that never shows keeps no line, no action and no card", () => {
    const s = setup()
    s.crew.declare(CREW)
    s.crew.started("helper")
    s.crew.say("helper", "Hi")
    s.crew.acted("helper", { kind: "apply", agent: "helper" })
    s.crew.finished("helper", { kind: "apply", edited: true })
    expect(s.crew.cards().map((card) => card.agent)).toEqual(["researcher", "trimmer"])
    expect(s.last().cursors.map((c) => c.id)).toEqual(["agent:researcher", "agent:trimmer"])
  })
})

describe("after the session ends here", () => {
  it("nothing is drawn or said once cleared, whatever still comes in", () => {
    const s = setup()
    s.crew.declare(CREW)
    s.crew.clear()
    const drawn = s.stage.presence.mock.calls.length
    s.crew.declare(CREW)
    s.crew.started("trimmer")
    s.crew.draw("trimmer", { at: { item: "v1" }, note: "Late" })
    s.crew.say("trimmer", "Trimmed the opening")
    s.crew.acted("trimmer", { kind: "apply" })
    s.crew.finished("trimmer", { kind: "apply", edited: true })
    s.crew.clear()
    expect(s.stage.presence.mock.calls.length).toBe(drawn)
    expect(s.stage.activity).not.toHaveBeenCalled()
    expect(s.crew.cards()).toEqual([])
  })

  it("nothing is drawn or said once stopped", async () => {
    const s = setup()
    s.crew.declare(CREW)
    s.crew.started("trimmer")
    s.crew.finished("trimmer", { kind: "apply", edited: true })
    s.crew.stop()
    const drawn = s.stage.presence.mock.calls.length
    s.crew.draw("trimmer", { at: { item: "v1" } })
    s.crew.say("trimmer", "Late")
    await vi.advanceTimersByTimeAsync(DONE_MS * 2)
    expect(s.stage.presence.mock.calls.length).toBe(drawn)
    expect(s.stage.activity).not.toHaveBeenCalled()
  })
})

describe("notes and the editor's log", () => {
  it("with an editor that logs notes and no line written yet, a note is held back, and drawn once a line was said", () => {
    let written = false
    const s = setup(TARGETS, () => written)
    s.stage.activity.mockImplementation(() => {
      written = true
    })
    s.crew.declare(CREW)
    s.crew.draw("researcher", { at: { item: "v2" }, gesture: { kind: "click", id: "g" }, note: "This take" })
    expect(s.cursorOf("researcher")).toMatchObject({ item: "v2", gesture: { kind: "click" } })
    expect(s.cursorOf("researcher")).not.toHaveProperty("note")
    s.crew.say("researcher", "This take has the best light")
    expect(s.cursorOf("researcher")).toMatchObject({ note: "This take" })
  })

  it("a held note is drawn as soon as the panel's own run writes the first line, with no new command", () => {
    let written = false
    let redraw: () => void = () => undefined
    const pictures: Array<{ cursors: readonly PresenceCursor[] }> = []
    const crew = createSessionCrew({
      stage: { presence: (cursors) => pictures.push({ cursors }), activity: vi.fn() },
      clock: browserClock,
      capabilities: () => TARGETS,
      outsideName: () => "Outside agent",
      onChange: () => undefined,
      notesShown: () => written,
      watchNotes: (listener) => {
        redraw = listener
        return () => {
          redraw = () => undefined
        }
      },
    })
    crew.declare(CREW)
    crew.draw("researcher", { note: "This take" })
    expect(crew.holdsNote("researcher")).toBe(true)
    expect(pictures.at(-1)!.cursors[0]).not.toHaveProperty("note")
    written = true
    redraw()
    expect(pictures.at(-1)!.cursors[0]).toMatchObject({ note: "This take" })
    expect(crew.holdsNote("researcher")).toBe(false)
    crew.clear()
    const drawn = pictures.length
    redraw()
    expect(pictures).toHaveLength(drawn)
  })

  it("with an editor that never logs notes, a note is drawn at once", () => {
    const s = setup(TARGETS, () => true)
    s.crew.declare(CREW)
    s.crew.draw("researcher", { note: "This take" })
    expect(s.cursorOf("researcher")).toMatchObject({ note: "This take" })
    expect(s.stage.activity).not.toHaveBeenCalled()
  })
})
