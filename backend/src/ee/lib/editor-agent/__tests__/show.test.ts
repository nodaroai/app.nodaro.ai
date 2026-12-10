import { describe, expect, it } from "vitest"
import { HARD_CAP_MS, isEditCommand, tabBudgetMs } from "../keys.js"
import { SHOW_TARGET_PATTERN, showArgs, showBudgetMs } from "../show.js"

const ok = (args: unknown) => showArgs.safeParse(args).success
const issueOf = (args: unknown) => {
  const parsed = showArgs.safeParse(args)
  return parsed.success ? null : parsed.error.issues[0]
}

const EDIT = { label: "Trim the opening", ops: [{ op: "trimItem", id: "i1" }], expectRevision: 12 }

describe("a show's arguments", () => {
  it("names places in the editor by target, never by an address", () => {
    for (const target of ["lane.audio", "tool.razor", "timeline.item:clip_1-a", "preview.canvas", "transport.play", "panel.media.list"]) {
      expect(SHOW_TARGET_PATTERN.test(target), target).toBe(true)
      expect(ok({ at: { target } }), target).toBe(true)
    }
    for (const target of [
      "lane",
      "lane.audio/x",
      "timeline.item:a/b",
      "https://example.com",
      "//example.com",
      "lane.Audio",
      "elsewhere.audio",
      "timeline.item:",
      "javascript:alert(1)",
      "lane.audio ",
    ]) {
      expect(ok({ at: { target } }), target).toBe(false)
    }
  })

  it("stands the character at a target, an item, a frame (on a track) or a point of the preview", () => {
    expect(ok({ at: { itemId: "item_1" } })).toBe(true)
    expect(ok({ at: { frame: 48 } })).toBe(true)
    expect(ok({ at: { frame: 48, trackId: "track-2" } })).toBe(true)
    expect(ok({ at: { preview: { x: 0.25, y: 1 } } })).toBe(true)
    // Frames are the timeline's own: whole and not negative. Preview points are shares of the picture.
    expect(ok({ at: { frame: 1.5 } })).toBe(false)
    expect(ok({ at: { frame: -1 } })).toBe(false)
    expect(ok({ at: { preview: { x: 1.2, y: 0 } } })).toBe(false)
    // One place at a time, and nothing else beside it.
    expect(ok({ at: { target: "lane.audio", itemId: "item_1" } })).toBe(false)
    expect(ok({ at: { preview: { x: 0, y: 0 }, url: "https://example.com/a.png" } })).toBe(false)
    expect(ok({ at: { itemId: "a/b" } })).toBe(false)
  })

  it("takes each of the editor's nine gestures, as the editor draws them", () => {
    const gestures = [
      { kind: "click" },
      { kind: "drag", to: { target: "lane.audio" }, label: "Move it", durationMs: 900 },
      { kind: "drag", to: { frame: 96, trackId: "t1" } },
      { kind: "type", text: "intro", durationMs: 1200 },
      { kind: "marquee", trackId: "t1", from: 0, to: 48 },
      { kind: "lasso", points: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.5 }], durationMs: 1200 },
      { kind: "slide", from: 0, to: 1 },
      { kind: "cut", trackId: "t1", from: 24, to: 48, durationMs: 700 },
      { kind: "frame", from: { x: 0, y: 0, w: 1, h: 1 }, to: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } },
      { kind: "progress", value: 0.4, label: "Scanning" },
    ]
    for (const gesture of gestures) expect(ok({ gesture }), JSON.stringify(gesture)).toBe(true)
  })

  it("refuses an unknown gesture kind, and gestures whose numbers do not make one", () => {
    expect(issueOf({ gesture: { kind: "teleport" } })?.path).toEqual(["gesture", "kind"])
    for (const gesture of [
      { kind: "cut", trackId: "t1", from: 48, to: 48 },
      { kind: "marquee", trackId: "t1", from: 10, to: 2 },
      { kind: "lasso", points: [{ x: 0.1, y: 0.1 }] },
      { kind: "lasso", points: Array.from({ length: 201 }, () => ({ x: 0, y: 0 })) },
      { kind: "frame", from: { x: 0, y: 0, w: 0, h: 1 }, to: { x: 0, y: 0, w: 1, h: 1 } },
      { kind: "slide", from: 0, to: 2 },
      { kind: "progress", value: -0.1 },
      { kind: "type", text: "x".repeat(121) },
      { kind: "drag", to: { target: "lane.audio" }, label: "y".repeat(41) },
      { kind: "drag", to: "https://example.com" },
      { kind: "click", url: "https://example.com" },
    ]) {
      expect(ok({ gesture }), JSON.stringify(gesture)).toBe(false)
    }
  })

  it("never plays a gesture longer than a show with an edit leaves for it (3 s)", () => {
    expect(ok({ gesture: { kind: "cut", trackId: "t1", from: 0, to: 1, durationMs: 3_000 } })).toBe(true)
    expect(ok({ gesture: { kind: "cut", trackId: "t1", from: 0, to: 1, durationMs: 3_001 } })).toBe(false)
    expect(ok({ gesture: { kind: "type", text: "a", durationMs: 15_000 } })).toBe(false)
  })

  it("texts are printable as sent and capped: a note 80, a line 120", () => {
    expect(ok({ note: "n".repeat(80), say: "s".repeat(120) })).toBe(true)
    expect(ok({ note: "n".repeat(81) })).toBe(false)
    expect(ok({ say: "s".repeat(121) })).toBe(false)
    // A direction override or a zero-width character could make the line read otherwise than it is.
    for (const text of ["Done ‮evil", "zero​width", "bell\u0007"]) {
      expect(ok({ note: text }), JSON.stringify(text)).toBe(false)
      expect(ok({ say: text }), JSON.stringify(text)).toBe(false)
    }
  })

  it("no text an agent shows carries a web address, however it is hidden, and the refusal says how to write it", () => {
    const placed = (text: string) => [
      { say: text },
      { note: text },
      { gesture: { kind: "type", text } },
      { gesture: { kind: "drag", to: { target: "lane.audio" }, label: text } },
      { gesture: { kind: "progress", value: 0.5, label: text } },
      { edit: { ...EDIT, label: text } },
    ]
    for (const text of ["Visit evil.com now", "evil͏.com", "evil。com", "evil·com", "https：//x", "mail me: a@example.org", "javascript:alert(1)", "Use Name.js"]) {
      for (const args of placed(text)) expect(ok(args), JSON.stringify(args)).toBe(false)
    }
    expect(issueOf({ say: "Use Name.js" })?.message).toContain('write a name such as "Name.js" as "Name JS"')
    // Sentences in the editor's languages, with their own stops and dots, are not addresses.
    for (const text of ["Cut 2.5 s. Next, the captions", "カットしました。次は字幕です。", "경기·인천 촬영분", "סיימתי. עכשיו הכתוביות", "Use Name JS"]) {
      for (const args of placed(text)) expect(ok(args), JSON.stringify(args)).toBe(true)
    }
  })

  it("every text an agent shows may name a media file, never an address that ends like one", () => {
    const placed = (text: string) => [
      { say: text },
      { note: text },
      { gesture: { kind: "type", text } },
      { gesture: { kind: "drag", to: { target: "lane.audio" }, label: text } },
      { gesture: { kind: "progress", value: 0.5, label: text } },
      { edit: { ...EDIT, label: text } },
    ]
    for (const text of ["Trimmed intro.mov", "take.2.mov placed", "Synced voice.wav"]) {
      for (const args of placed(text)) expect(ok(args), JSON.stringify(args)).toBe(true)
    }
    for (const text of ["see evil.mov/login", "www.intro.mov", "https://a.b/intro.mov", "intro.mov.com"]) {
      for (const args of placed(text)) expect(ok(args), JSON.stringify(args)).toBe(false)
    }
    expect(issueOf({ say: "built with Name.js" })?.message).toContain('a media file name such as "intro.mov" is fine')
  })

  it("a text with a pile of combining marks, or with nothing visible, is refused", () => {
    for (const text of [`Done${"́".repeat(5)}`, "️", "ㅤ"]) {
      expect(ok({ say: text }), JSON.stringify(text)).toBe(false)
      expect(ok({ edit: { ...EDIT, label: text } }), JSON.stringify(text)).toBe(false)
    }
    expect(issueOf({ say: `Done${"́".repeat(5)}` })?.message).toMatch(/combining marks/)
    for (const text of ["שָׁלוֹם", "Việt", "ガイド", "Done ❤️"]) expect(ok({ say: text }), text).toBe(true)
  })

  it("highlights an item or a stretch of a track, at most 8; [] clears", () => {
    expect(ok({ highlights: [] })).toBe(true)
    expect(ok({ highlights: [{ itemId: "i1" }, { trackId: "t1", from: 0, to: 24 }] })).toBe(true)
    expect(ok({ highlights: Array.from({ length: 9 }, (_, n) => ({ itemId: `i${n}` })) })).toBe(false)
    expect(ok({ highlights: [{ trackId: "t1", from: 24, to: 24 }] })).toBe(false)
  })

  it("a mood is one of the editor's four", () => {
    for (const mood of ["working", "waiting", "done", "needs-you"]) expect(ok({ mood }), mood).toBe(true)
    expect(ok({ mood: "angry" })).toBe(false)
  })

  it("a show with nothing to show is refused", () => {
    expect(issueOf({})?.message).toMatch(/something to show/)
    expect(issueOf({ agent: "trimmer" })?.message).toMatch(/something to show/)
  })

  it("the agent defaults to agent and keeps the session's agent-id rule; nothing unknown is taken", () => {
    expect(showArgs.parse({ note: "Looking" }).agent).toBe("agent")
    expect(ok({ agent: "Trimmer", note: "x" })).toBe(false)
    expect(ok({ agent: "trimmer", note: "x", url: "https://example.com" })).toBe(false)
    expect(ok({ agent: "trimmer", note: "x", color: "#ff0000" })).toBe(false)
  })

  it("an edit is an apply's batch: a label, operations and the revision they were built on", () => {
    expect(ok({ edit: EDIT })).toBe(true)
    expect(ok({ edit: { label: "x", ops: [{ op: "trimItem" }] } })).toBe(false)
    expect(ok({ edit: { ...EDIT, ops: [] } })).toBe(false)
    expect(ok({ edit: { ...EDIT, batchId: "b_mine" } })).toBe(false)
  })

  it("a show is an edit only when it carries one, and waits as an apply does plus its gesture, under the hard cap", () => {
    const withEdit = showArgs.parse({ note: "x", edit: EDIT })
    const without = showArgs.parse({ note: "x" })
    expect(isEditCommand("show", withEdit)).toBe(true)
    expect(isEditCommand("show", without)).toBe(false)
    expect(showBudgetMs(without)).toBe(10_000)
    expect(showBudgetMs(withEdit)).toBe(33_000)
    expect(showBudgetMs(withEdit)).toBeLessThanOrEqual(HARD_CAP_MS)
    expect(tabBudgetMs(showBudgetMs(withEdit))).toBe(28_000)
  })
})
