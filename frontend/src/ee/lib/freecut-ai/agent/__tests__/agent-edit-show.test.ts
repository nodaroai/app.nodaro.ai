import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ActivityLine, PresenceCursor, PresenceHighlight } from "../../editor-link"
import type { CrewEntry } from "../../crew/crew-looks"
import { beatsOf, landedItems, readShownTimeline } from "../agent-edit-show"
import { createSessionCrew, DONE_MS } from "../agent-crew"
import { browserClock } from "../agent-stream"
import { harness } from "./command-harness"

/**
 * An agent's edit, seen as it is made: its character walks to what the edit
 * changes, plays the editor's gesture for it, the edit lands, and what it made
 * is lit up until the character goes back. Only where the server offers crews.
 */
const CAPABILITIES = ["edit-ops", "timeline-read", "playback", "presence", "presence-targets", "agent-session", "agent-deadline"]
const CREW: CrewEntry[] = [{ agent: "trimmer", name: "Trimmer", color: "#eab308", role: null, home: "lane.audio" }]
const TIMELINE = {
  fps: 30,
  width: 1000,
  height: 500,
  durationInFrames: 300,
  currentFrame: 45,
  items: [
    { id: "v1", type: "video", trackId: "t1", from: 0, durationInFrames: 100, mediaId: "m1", sourceStart: 0, sourceFps: 30, transform: { x: 0, y: 0, width: 1000, height: 500 } },
    { id: "v2", type: "video", trackId: "t1", from: 100, durationInFrames: 200, mediaId: "m2" },
  ],
}
const batch = (ops: Array<Record<string, unknown>>, agent = "trimmer", n = 1) => ({ label: "Trim", agent, ops, expectRevision: 7, batchId: `b_00000000-0000-4000-8000-${String(n).padStart(12, "0")}` })

function setup({ showEdits = true, capabilities = CAPABILITIES }: { showEdits?: boolean; capabilities?: readonly string[] } = {}) {
  const pictures: Array<{ readonly cursors: readonly PresenceCursor[]; readonly highlights: readonly PresenceHighlight[] }> = []
  const lines: ActivityLine[] = []
  const crew = createSessionCrew({
    stage: { presence: (cursors, highlights) => void pictures.push({ cursors, highlights }), activity: (added) => void lines.push(...added) },
    clock: browserClock,
    capabilities: () => capabilities,
    outsideName: () => "Outside agent",
    onChange: () => undefined,
  })
  crew.declare(CREW)
  const h = harness({ capabilities: () => capabilities, crew, showEdits })
  h.link.readTimeline.mockResolvedValue({ revision: 7, timeline: TIMELINE })
  h.link.applyOps.mockResolvedValue({ ok: true, results: [], revision: 8 })
  const cursor = (id = "agent:trimmer") => pictures.at(-1)?.cursors.find((c) => c.id === id)
  const gestures = () => pictures.flatMap((p) => p.cursors.flatMap((c) => (c.gesture ? [c.gesture.kind] : [])))
  return { ...h, crew, pictures, lines, cursor, gestures }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe("an edit moves its agent", () => {
  it("walks to the cut, plays it before the edit lands, lights the result, then goes home", async () => {
    const s = setup()
    s.link.applyOps.mockResolvedValue({ ok: true, results: [{ id: "v2" }], revision: 8 })
    const answered = s.answer("apply", batch([{ op: "trimEnd", id: "v2", amount: -50 }]))
    await vi.advanceTimersByTimeAsync(200)
    expect(s.cursor()).toMatchObject({ frame: 250, trackId: "t1", mood: "working" })
    await vi.advanceTimersByTimeAsync(400)
    expect(s.cursor()?.gesture).toMatchObject({ kind: "cut", trackId: "t1", from: 250, to: 300 })
    expect(s.link.applyOps).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await answered).toMatchObject({ ok: true, result: { applied: true, revision: 8 } })
    expect(s.cursor()).toMatchObject({ item: "v2", mood: "done" })
    expect(s.pictures.at(-1)?.highlights).toMatchObject([{ item: "v2" }])
    await vi.advanceTimersByTimeAsync(DONE_MS + 10)
    expect(s.cursor()).toMatchObject({ target: "lane.audio", mood: "waiting" })
    expect(s.pictures.at(-1)?.highlights).toEqual([])
  })

  it("draws an agent nobody declared too, under the neutral name", async () => {
    const s = setup()
    const answered = s.answer("apply", batch([{ op: "updateItem", id: "v1", updates: { volume: -6 } }], "stranger"))
    await vi.advanceTimersByTimeAsync(200)
    expect(s.cursor("agent:stranger")).toMatchObject({ name: "Outside agent", item: "v1" })
    await vi.advanceTimersByTimeAsync(3_000)
    expect(await answered).toMatchObject({ ok: true })
  })

  it("goes back at once when the edit is refused", async () => {
    const s = setup()
    s.link.applyOps.mockResolvedValue({ ok: false, reason: "revision_changed", revision: 9 })
    const answered = s.answer("apply", batch([{ op: "removeItems", ids: ["v1"] }]))
    await vi.advanceTimersByTimeAsync(3_000)
    expect(await answered).toMatchObject({ ok: false, error: { code: "revision_changed" } })
    expect(s.cursor()).toMatchObject({ target: "lane.audio", mood: "waiting" })
    expect(s.cursor()?.gesture).toBeUndefined()
  })

  it("where the server offers no crews, an edit draws nothing and waits for nothing", async () => {
    const s = setup({ showEdits: false })
    expect(await s.answer("apply", batch([{ op: "removeItems", ids: ["v1"] }], "stranger"))).toMatchObject({ ok: true })
    expect(s.gestures()).toEqual([])
    expect(s.pictures.every((p) => p.cursors.every((c) => c.id === "agent:trimmer"))).toBe(true)
    expect(s.link.readTimeline).not.toHaveBeenCalled()
  })

  it("lands all the same when the timeline cannot be read, or the tab is hidden", async () => {
    const s = setup()
    s.link.readTimeline.mockRejectedValue(new Error("gone"))
    const answered = s.answer("apply", batch([{ op: "removeItems", ids: ["v1"] }]))
    await vi.advanceTimersByTimeAsync(3_000)
    expect(await answered).toMatchObject({ ok: true })
    expect(s.gestures()).toContain("click")
    vi.spyOn(document, "hidden", "get").mockReturnValue(true)
    expect(await s.answer("apply", batch([{ op: "removeItems", ids: ["v2"] }], "trimmer", 2))).toMatchObject({ ok: true })
  })

  it("never eats the time the edit needs", async () => {
    const s = setup()
    expect(await s.answer("apply", batch([{ op: "removeItems", ids: ["v1"] }]), { budgetMs: 4_000 })).toMatchObject({ ok: true })
    expect(s.gestures()).toEqual([])
  })

  it("applies nothing when the session stops during the gesture", async () => {
    const s = setup()
    s.runner.run(s.command("apply", batch([{ op: "removeItems", ids: ["v1"] }])))
    await vi.advanceTimersByTimeAsync(300)
    s.runner.stop()
    await vi.advanceTimersByTimeAsync(3_000)
    expect(s.link.applyOps).not.toHaveBeenCalled()
  })

  it("plays one gesture of a batch when other agents wait behind it", async () => {
    const ops = [{ op: "removeItems", ids: ["v1"] }, { op: "updateItem", id: "v2", updates: { volume: 0 } }]
    const alone = setup()
    const one = alone.answer("apply", batch(ops))
    await vi.advanceTimersByTimeAsync(4_000)
    await one
    expect(new Set(alone.gestures())).toEqual(new Set(["cut", "click"]))
    const busy = setup()
    busy.runner.run(busy.command("apply", batch(ops)))
    busy.runner.run(busy.command("timeline", {}))
    await vi.advanceTimersByTimeAsync(4_000)
    expect(new Set(busy.gestures())).toEqual(new Set(["cut"]))
  })
})

describe("the editor's activity log", () => {
  const run = async (s: ReturnType<typeof setup>, kind: "apply" | "show" | "undo", args: Record<string, unknown>) => {
    const answered = s.answer(kind, args)
    await vi.advanceTimersByTimeAsync(4_000)
    return answered
  }

  it("says what each edit did under its agent's name, and what an undo took back", async () => {
    const s = setup()
    const edit = batch([{ op: "removeItems", ids: ["v1"] }])
    expect(await run(s, "apply", edit)).toMatchObject({ ok: true })
    expect(s.lines).toEqual([{ agent: "Trimmer", color: "#eab308", text: "Trim" }])
    // The card names it as the last action, not as something the agent said.
    expect(s.crew.cards()[0]).toMatchObject({ said: null, lastAction: { label: "Trim" } })
    expect(await run(s, "apply", batch([{ op: "removeItems", ids: ["v2"] }], "stranger", 2))).toMatchObject({ ok: true })
    expect(s.lines.at(-1)).toMatchObject({ agent: "Outside agent", text: "Trim" })
    s.link.undoBatch.mockResolvedValue({ undone: true, revision: 9 })
    expect(await run(s, "undo", { batchId: edit.batchId })).toMatchObject({ ok: true })
    expect(s.lines.at(-1)).toMatchObject({ agent: "Trimmer", text: "↩ Trim" })
  })

  it("says nothing of a refused edit, or where the server offers no crews", async () => {
    const refused = setup()
    refused.link.applyOps.mockResolvedValue({ ok: false, reason: "revision_changed", revision: 9 })
    await run(refused, "apply", batch([{ op: "removeItems", ids: ["v1"] }]))
    expect(refused.lines).toEqual([])
    const off = setup({ showEdits: false })
    expect(await run(off, "apply", batch([{ op: "removeItems", ids: ["v1"] }]))).toMatchObject({ ok: true })
    expect(off.lines).toEqual([])
  })

  it("a show's own words stand for its edit's line", async () => {
    const s = setup()
    const shown = (id: string, n: number, more: Record<string, unknown> = {}) => {
      const { agent, batchId, ...edit } = batch([{ op: "removeItems", ids: [id] }], "trimmer", n)
      return run(s, "show", { agent, batchId, edit, ...more })
    }
    expect(await shown("v1", 1, { say: "Cut the intro" })).toMatchObject({ ok: true })
    expect(s.lines.map((line) => line.text)).toEqual(["Cut the intro"])
    expect(await shown("v2", 2)).toMatchObject({ ok: true })
    expect(s.lines.at(-1)?.text).toBe("Trim")
  })
})

describe("what an operation looks like", () => {
  const timeline = readShownTimeline(TIMELINE)
  it.each([
    [{ op: "removeItems", ids: ["v1"] }, { kind: "cut", from: 0, to: 100 }],
    [{ op: "trimStart", id: "v2", amount: 10 }, { kind: "cut", from: 100, to: 110 }],
    [{ op: "fitItem", id: "v2", durationInFrames: 250 }, { kind: "drag", to: { frame: 350, trackId: "t1" } }],
    [{ op: "moveItem", id: "v2", from: 400 }, { kind: "drag", to: { frame: 400, trackId: "t1" } }],
    [{ op: "placeMedia", mediaId: "m3", from: 60 }, { kind: "drag", to: { frame: 60 } }],
    [{ op: "addText", text: "Hello" }, { kind: "type", text: "Hello" }],
    [{ op: "removeSourceRanges", mediaId: "m1", ranges: [{ start: 1, end: 2 }] }, { kind: "cut", from: 30, to: 60 }],
    [{ op: "setTransform", id: "v1", transform: { width: 500, height: 250 } }, { kind: "frame", from: { x: 0, y: 0, w: 1, h: 1 }, to: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } }],
    [{ op: "split", id: "v1", frame: 40 }, { kind: "click" }],
  ])("%o", (op, gesture) => {
    expect(beatsOf([op], timeline)[0]?.gesture).toMatchObject(gesture)
  })

  it("an operation it does not know, or with nothing to point at, plays nothing and never throws", () => {
    expect(beatsOf([{ op: "somethingNew" }, { op: "addTrack" }, { op: 4, ids: "x" }], timeline)).toEqual([])
  })

  it("lights what was made, never what was removed or what is no item", () => {
    const ops = [{ op: "addClip" }, { op: "removeItems", ids: ["v1"] }, { op: "addTransition", leftClipId: "v1" }]
    expect(landedItems(ops, [{ created: [{ id: "n1" }] }, { removed: 1 }, { id: "tr1" }])).toEqual(["n1"])
  })
})

describe("playback", () => {
  it("seeks to the time as a frame, and says where the playhead is", async () => {
    const s = setup({ showEdits: false })
    expect(await s.answer("playback", { action: "seek", atSeconds: 2 })).toMatchObject({ ok: true, result: { action: "seek", atSeconds: 2, durationSeconds: 10 } })
    expect(s.link.playback).toHaveBeenCalledWith("seek", 60)
  })

  it("plays and pauses where the playhead is, and stops at the end of the timeline", async () => {
    const s = setup({ showEdits: false })
    expect(await s.answer("playback", { action: "pause" })).toMatchObject({ result: { atSeconds: 1.5 } })
    expect(s.link.playback).toHaveBeenLastCalledWith("pause", undefined)
    await s.answer("playback", { action: "play", atSeconds: 99 })
    expect(s.link.playback).toHaveBeenLastCalledWith("play", 300)
  })

  it("a read session may play; a seek without a time, and an editor without playback, are refused", async () => {
    const h = harness({ grant: "read" })
    expect(await h.answer("playback", { action: "play" })).toMatchObject({ ok: true })
    expect(await h.answer("playback", { action: "seek" })).toMatchObject({ error: { code: "invalid_command" } })
    const old = setup({ showEdits: false, capabilities: ["agent-session"] })
    expect(await old.answer("playback", { action: "play" })).toMatchObject({ error: { code: "editor_too_old" } })
    expect(old.link.playback).not.toHaveBeenCalled()
  })

  it("the agent presses the play button first, where crews are on", async () => {
    const s = setup()
    const answered = s.answer("playback", { action: "play", agent: "trimmer" })
    await vi.advanceTimersByTimeAsync(500)
    expect(s.cursor()).toMatchObject({ target: "transport.play", gesture: { kind: "click" } })
    expect(s.link.playback).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await answered).toMatchObject({ ok: true })
    expect(s.cursor()).toMatchObject({ target: "lane.audio" })
  })
})
