import { afterEach, describe, expect, it, vi } from "vitest"
import type { PresenceCursor, PresenceHighlight } from "../../editor-link"
import type { CrewEntry } from "../../crew/crew-looks"
import { COMMAND_KINDS_RUN } from "../agent-commands"
import { createSessionCrew } from "../agent-crew"
import { browserClock } from "../agent-stream"
import { harness } from "./command-harness"

/**
 * An agent's show, carried out in the person's tab: its character drawn in
 * the editor, its line said in the editor's log, and, with an edit, the
 * gesture played first and the edit applied after it as an apply would be,
 * in one command.
 */
const BASE = ["edit-ops", "timeline-read", "playback", "presence", "agent-session"]
const TARGETS = [...BASE, "presence-targets", "studio-layout"]
const CREW: CrewEntry[] = [{ agent: "trimmer", name: "Trimmer", color: "#eab308", role: "Cuts the dead air", home: "lane.video" }]
const EDIT = { label: "Trim the opening", ops: [{ op: "remove", itemId: "v1" }], expectRevision: 7 }
const BATCH = "b_00000000-0000-4000-8000-000000000001"

function setup({ capabilities = TARGETS, grant = "edit" as "read" | "edit", notesShown }: { capabilities?: readonly string[]; grant?: "read" | "edit"; notesShown?: () => boolean } = {}) {
  const order: string[] = []
  const pictures: Array<{ readonly cursors: readonly PresenceCursor[]; readonly highlights: readonly PresenceHighlight[] }> = []
  const stage = {
    presence: vi.fn((cursors: readonly PresenceCursor[], highlights: readonly PresenceHighlight[]) => {
      order.push("draw")
      pictures.push({ cursors, highlights })
    }),
    activity: vi.fn(() => {
      order.push("say")
    }),
  }
  const crew = createSessionCrew({ stage, clock: browserClock, capabilities: () => capabilities, outsideName: () => "Outside agent", onChange: () => undefined, ...(notesShown ? { notesShown } : {}) })
  crew.declare(CREW)
  order.length = 0
  pictures.length = 0
  const h = harness({ capabilities: () => capabilities, crew, grant })
  h.link.applyOps.mockImplementation(async () => {
    order.push("apply")
    return { ok: true, results: [{ id: "v1" }], revision: 8 }
  })
  const trimmer = () => pictures.at(-1)?.cursors.find((c) => c.id === "agent:trimmer")
  /** Nothing was drawn but the crew at its homes (a refused show at most has its agent look busy for that moment). */
  const drewNothing = () => pictures.every((p) => p.cursors.every((c) => c.target === "lane.video" && !c.gesture && !c.note) && p.highlights.length === 0)
  return { ...h, stage, crew, order, pictures, trimmer, drewNothing }
}

/** A show's time in the tab: 5 s at most without an edit (what is left of it arrives), 28 s with one. */
const NO_EDIT = { budgetMs: 4_800 }
const WITH_EDIT = { budgetMs: 28_000 }

afterEach(() => vi.useRealTimers())

describe("a show", () => {
  it("the panel says it runs shows", () => {
    expect(COMMAND_KINDS_RUN).toEqual(["timeline", "apply", "undo", "add_media", "frames", "show", "playback"])
  })

  it("draws the agent's character at its target and answers shown, though the server hands it under 5 s", async () => {
    const s = setup()
    const reply = await s.answer("show", { agent: "trimmer", at: { target: "timeline.item:v2" }, gesture: { kind: "click" } }, NO_EDIT)
    expect(reply).toMatchObject({ ok: true, result: { shown: true } })
    expect(s.trimmer()).toMatchObject({ id: "agent:trimmer", name: "Trimmer", color: "#eab308", target: "timeline.item:v2", gesture: { kind: "click", id: expect.any(String) } })
    expect(s.link.applyOps).not.toHaveBeenCalled()
  })

  it("each of the nine gestures reaches the editor in its own shape", async () => {
    const s = setup()
    const gestures: Array<[Record<string, unknown>, Record<string, unknown>]> = [
      [{ kind: "click" }, { kind: "click" }],
      [{ kind: "drag", to: { target: "lane.audio" }, label: "Music", durationMs: 900 }, { kind: "drag", to: "lane.audio", label: "Music", durationMs: 900 }],
      [{ kind: "drag", to: { frame: 30, trackId: "t2" } }, { kind: "drag", to: { frame: 30, trackId: "t2" } }],
      [{ kind: "type", text: "Hello there", durationMs: 600 }, { kind: "type", text: "Hello there", durationMs: 600 }],
      [{ kind: "marquee", trackId: "t1", from: 0, to: 48 }, { kind: "marquee", trackId: "t1", from: 0, to: 48 }],
      [{ kind: "lasso", points: [{ x: 0.1, y: 0.1 }, { x: 0.4, y: 0.5 }] }, { kind: "lasso", points: [{ x: 0.1, y: 0.1 }, { x: 0.4, y: 0.5 }] }],
      [{ kind: "slide", from: 0.2, to: 0.8, durationMs: 700 }, { kind: "slide", from: 0.2, to: 0.8, durationMs: 700 }],
      [{ kind: "cut", trackId: "t1", from: 10, to: 40, durationMs: 700 }, { kind: "cut", trackId: "t1", from: 10, to: 40, durationMs: 700 }],
      [
        { kind: "frame", from: { x: 0, y: 0, w: 1, h: 1 }, to: { x: 0.2, y: 0.1, w: 0.5, h: 0.8 }, durationMs: 900 },
        { kind: "frame", from: { x: 0, y: 0, w: 1, h: 1 }, to: { x: 0.2, y: 0.1, w: 0.5, h: 0.8 }, durationMs: 900 },
      ],
      [{ kind: "progress", value: 0.5, label: "Levels" }, { kind: "progress", value: 0.5, label: "Levels" }],
    ]
    const ids = new Set<string>()
    for (const [sent, drawn] of gestures) {
      expect(await s.answer("show", { agent: "trimmer", gesture: sent }, NO_EDIT)).toMatchObject({ ok: true })
      const { id, ...shape } = s.trimmer()!.gesture as unknown as { id: string }
      expect(shape).toEqual(drawn)
      ids.add(id)
    }
    // A new id each time: the same gesture shown again plays again.
    expect(ids.size).toBe(gestures.length)
  })

  it("highlights replace only this agent's", async () => {
    const s = setup()
    s.crew.draw("helper", { at: { item: "v9" }, highlights: [{ item: "v9" }] })
    await s.answer("show", { agent: "trimmer", highlights: [{ itemId: "v1" }, { trackId: "t1", from: 0, to: 48 }] }, NO_EDIT)
    await s.answer("show", { agent: "trimmer", highlights: [{ itemId: "v2" }] }, NO_EDIT)
    expect(s.pictures.at(-1)!.highlights.map((h) => h.id)).toEqual(["agent:trimmer:h0", "agent:helper:h0"])
    expect(s.pictures.at(-1)!.highlights[0]).toEqual({ id: "agent:trimmer:h0", color: "#eab308", item: "v2" })
  })

  it("say is posted as one activity line in the agent's name and colour", async () => {
    const s = setup()
    await s.answer("show", { agent: "trimmer", say: "Cut 2 s of silence at the start" }, NO_EDIT)
    expect(s.stage.activity).toHaveBeenCalledTimes(1)
    expect(s.stage.activity).toHaveBeenCalledWith([{ agent: "Trimmer", color: "#eab308", text: "Cut 2 s of silence at the start" }])
  })

  it("a note is drawn and never sent as a line; the line goes before the note is drawn", async () => {
    const s = setup()
    await s.answer("show", { agent: "trimmer", note: "Trimming the dead air", say: "On it" }, NO_EDIT)
    expect(s.trimmer()).toMatchObject({ note: "Trimming the dead air" })
    expect(s.stage.activity.mock.calls.flat(2)).toEqual([{ agent: "Trimmer", color: "#eab308", text: "On it" }])
    expect(s.order.indexOf("say")).toBeLessThan(s.order.lastIndexOf("draw"))
  })

  it("an agent not in the crew is drawn under the neutral words", async () => {
    const s = setup()
    await s.answer("show", { agent: "helper", at: { itemId: "v3" } }, NO_EDIT)
    expect(s.pictures.at(-1)!.cursors.find((c) => c.id === "agent:helper")).toMatchObject({ name: "Outside agent", color: "#a3a3b8", item: "v3" })
  })

  it("a show with an edit draws first, then applies under the same revision and commitBy", async () => {
    vi.useFakeTimers()
    const s = setup({ capabilities: [...TARGETS, "agent-deadline"] })
    const command = s.command("show", { agent: "trimmer", gesture: { kind: "cut", trackId: "t1", from: 0, to: 48, durationMs: 700 }, say: "Trimmed the opening", edit: EDIT, batchId: BATCH }, WITH_EDIT)
    s.runner.run(command)
    await vi.advanceTimersByTimeAsync(699)
    expect(s.link.applyOps).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await s.runner.idle()
    expect(s.order.indexOf("draw")).toBeLessThan(s.order.indexOf("apply"))
    expect(s.order.indexOf("apply")).toBeLessThan(s.order.indexOf("say"))
    expect(s.link.applyOps).toHaveBeenCalledWith("Trim the opening", EDIT.ops, expect.objectContaining({ batchId: BATCH, agent: "trimmer", expectRevision: 7, commitBy: command.receivedAt + 28_000 - 500 }))
    expect(s.replies.at(-1)).toMatchObject({ ok: true, result: { shown: true, applied: true, batchId: BATCH, revision: 8, results: [{ id: "v1" }] } })
    // Its character shows it is done once the edit landed.
    expect(s.trimmer()!.mood).toBe("done")
  })

  it("the draw never pushes the apply past the time it needs", async () => {
    vi.useFakeTimers()
    // An editor that does not keep the deadline needs 17 s left to be posted an edit: a show handed 18 s waits 1 s at most.
    const s = setup()
    s.runner.run(s.command("show", { agent: "trimmer", gesture: { kind: "cut", trackId: "t1", from: 0, to: 48, durationMs: 3_000 }, edit: EDIT, batchId: BATCH }, { budgetMs: 18_000 }))
    await vi.advanceTimersByTimeAsync(999)
    expect(s.link.applyOps).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await s.runner.idle()
    expect(s.link.applyOps).toHaveBeenCalledTimes(1)
    expect(s.replies.at(-1)).toMatchObject({ ok: true, result: { applied: true } })
  })

  it("a refused edit logs no line and answers the refusal; the character stays where it was drawn", async () => {
    const s = setup()
    s.link.applyOps.mockResolvedValueOnce({ ok: false, reason: "revision_changed", revision: 9, error: { message: "The timeline changed." } })
    const reply = await s.answer("show", { agent: "trimmer", at: { itemId: "v1" }, mood: "needs-you", say: "Trimmed", edit: EDIT, batchId: BATCH }, WITH_EDIT)
    expect(reply).toMatchObject({ ok: false, error: { code: "revision_changed", details: { expectedRevision: 7, revision: 9 } } })
    expect(s.stage.activity).not.toHaveBeenCalled()
    expect(s.trimmer()).toMatchObject({ item: "v1", mood: "needs-you" })
  })

  it("a show without its revision is refused before anything is drawn, like an apply", async () => {
    const s = setup()
    const reply = await s.answer("show", { agent: "trimmer", at: { itemId: "v1" }, edit: { label: "x", ops: EDIT.ops }, batchId: BATCH }, WITH_EDIT)
    expect(reply).toMatchObject({ ok: false, error: { code: "revision_required" } })
    expect(s.drewNothing()).toBe(true)
    expect(s.link.applyOps).not.toHaveBeenCalled()
  })

  it("a show past its deadline draws nothing and answers too_late", async () => {
    const s = setup()
    expect(await s.answer("show", { agent: "trimmer", at: { itemId: "v1" }, say: "Late" }, { budgetMs: 1_500 })).toMatchObject({ ok: false, error: { code: "too_late" } })
    expect(await s.answer("show", { agent: "trimmer", at: { itemId: "v1" }, edit: EDIT, batchId: BATCH }, { budgetMs: 12_000 })).toMatchObject({ ok: false, error: { code: "too_late" } })
    expect(s.drewNothing()).toBe(true)
    expect(s.stage.activity).not.toHaveBeenCalled()
    expect(s.link.applyOps).not.toHaveBeenCalled()
  })

  it("a show with an edit on a read session is refused by the tab too, and one without an edit runs there", async () => {
    const s = setup({ grant: "read" })
    expect(await s.answer("show", { agent: "trimmer", at: { itemId: "v1" }, edit: EDIT, batchId: BATCH }, WITH_EDIT)).toMatchObject({ ok: false, error: { code: "read_only_session" } })
    expect(s.pictures).toEqual([])
    expect(s.trimmer()).toBeUndefined()
    expect(await s.answer("show", { agent: "trimmer", at: { itemId: "v1" } }, NO_EDIT)).toMatchObject({ ok: true, result: { shown: true } })
  })

  it("pointing at a target or gesturing in an editor without presence-targets answers editor_too_old", async () => {
    const s = setup({ capabilities: BASE })
    expect(await s.answer("show", { agent: "trimmer", at: { target: "tool.razor" } }, NO_EDIT)).toMatchObject({ ok: false, error: { code: "editor_too_old" } })
    expect(await s.answer("show", { agent: "trimmer", gesture: { kind: "click" } }, NO_EDIT)).toMatchObject({ ok: false, error: { code: "editor_too_old" } })
    // No home is drawn in such an editor, and the refused shows drew nothing.
    expect(s.pictures.every((p) => p.cursors.length === 0)).toBe(true)
    // An item it can still point at.
    expect(await s.answer("show", { agent: "trimmer", at: { itemId: "v1" } }, NO_EDIT)).toMatchObject({ ok: true })
  })

  it("a place that is not one of the editor's own is refused, and nothing is drawn", async () => {
    const s = setup()
    for (const at of [{ target: "https://example.com/x" }, { target: "lane.video/../x" }, { itemId: "v 1" }, { frame: -1 }, { preview: { x: 2, y: 0 } }]) {
      expect(await s.answer("show", { agent: "trimmer", at }, NO_EDIT)).toMatchObject({ ok: false, error: { code: "invalid_command" } })
    }
    expect(await s.answer("show", { agent: "trimmer", gesture: { kind: "teleport" } }, NO_EDIT)).toMatchObject({ ok: false, error: { code: "invalid_command" } })
    expect(await s.answer("show", { agent: "trimmer" }, NO_EDIT)).toMatchObject({ ok: false, error: { code: "invalid_command" } })
    expect(s.drewNothing()).toBe(true)
  })

  it("an unknown kind still answers unknown_command", async () => {
    const s = setup()
    expect(await s.answer("dance", { agent: "trimmer" }, NO_EDIT)).toMatchObject({ ok: false, error: { code: "unknown_command" } })
  })

  it("the agent's character works while its show runs, and the badge hears what it did", async () => {
    const onActivity = vi.fn()
    const s = setup()
    const h = harness({ capabilities: () => TARGETS, crew: s.crew, onActivity })
    await h.answer("show", { agent: "trimmer", mood: "working", edit: EDIT, batchId: BATCH }, WITH_EDIT)
    expect(onActivity).toHaveBeenCalledWith({ kind: "show", label: "Trim the opening", agent: "trimmer" })
    expect(s.crew.cards()[0]!.lastAction).toEqual({ kind: "show", label: "Trim the opening", agent: "trimmer" })
  })

  it("an edit that lands after the session ended here says nothing, in this session or the next", async () => {
    const s = setup()
    let land: (value: { ok: boolean; results: unknown[]; revision: number }) => void = () => undefined
    s.link.applyOps.mockImplementationOnce(() => new Promise((resolve) => (land = resolve)))
    s.runner.run(s.command("show", { agent: "trimmer", say: "Trimmed the opening", edit: EDIT, batchId: BATCH }, WITH_EDIT))
    await vi.waitFor(() => expect(s.link.applyOps).toHaveBeenCalled())
    // Disconnect: the session's crew goes, its commands stop.
    s.crew.clear()
    s.runner.stop()
    const drawn = s.stage.presence.mock.calls.length
    land({ ok: true, results: [], revision: 8 })
    await s.runner.idle()
    expect(s.stage.activity).not.toHaveBeenCalled()
    expect(s.stage.presence.mock.calls.length).toBe(drawn)
    expect(s.replies).toEqual([])
  })

  it("every text is cleaned again before it is drawn or said", async () => {
    const s = setup()
    const reply = await s.answer(
      "show",
      { agent: "trimmer", note: "Trim\u200B\u202Eming", say: "Cut\u2028the\u3164 start\u0007now", gesture: { kind: "type", text: `a${"\u0301".repeat(9)}` } },
      NO_EDIT,
    )
    expect(reply).toMatchObject({ ok: true })
    expect(s.trimmer()).toMatchObject({ note: "Trimming", gesture: { kind: "type", text: `a${"\u0301".repeat(4)}` } })
    expect(s.stage.activity).toHaveBeenCalledWith([{ agent: "Trimmer", color: "#eab308", text: "Cut the start now" }])
  })

  it("a show filed under an id that is not an agent's is refused, and nothing is drawn", async () => {
    const s = setup()
    for (const agent of ["Trimmer", "trim mer", "-x", "a".repeat(41), 7]) {
      expect(await s.answer("show", { agent, at: { itemId: "v1" } }, NO_EDIT)).toMatchObject({ ok: false, error: { code: "invalid_command" } })
    }
    expect(s.drewNothing()).toBe(true)
  })

  it("a note the editor would log is held back, and the answer says so", async () => {
    let written = false
    const s = setup({ notesShown: () => written })
    s.stage.activity.mockImplementation(() => {
      s.order.push("say")
      written = true
    })
    expect(await s.answer("show", { agent: "trimmer", at: { itemId: "v1" }, note: "Here" }, NO_EDIT)).toMatchObject({ ok: true, result: { shown: true, noteHeld: true } })
    expect(s.trimmer()).not.toHaveProperty("note")
    // With its line, the note is drawn, and nothing is held.
    const reply = await s.answer("show", { agent: "trimmer", note: "Here", say: "Trimmed" }, NO_EDIT)
    expect(reply).toMatchObject({ ok: true, result: { shown: true } })
    expect((reply as { result: Record<string, unknown> }).result).not.toHaveProperty("noteHeld")
    expect(s.trimmer()).toMatchObject({ note: "Here" })
  })

  it("a show with an edit whose line is said after it lands draws its note then, and holds nothing", async () => {
    let written = false
    const s = setup({ notesShown: () => written })
    s.stage.activity.mockImplementation(() => {
      written = true
    })
    const reply = await s.answer("show", { agent: "trimmer", note: "Here", say: "Trimmed", edit: EDIT, batchId: BATCH }, WITH_EDIT)
    expect((reply as { result: Record<string, unknown> }).result).not.toHaveProperty("noteHeld")
    expect(s.trimmer()).toMatchObject({ note: "Here" })
  })
})
