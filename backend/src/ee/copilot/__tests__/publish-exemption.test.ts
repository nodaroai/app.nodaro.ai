/**
 * The one denial a user is allowed to lift, and everything that stays.
 *
 * A publisher posts under an account the user already connected, so the harm
 * ceiling is unwanted content on their own timeline — recoverable, and theirs to
 * accept. A webhook or a scraper names an arbitrary host in node data, so the
 * harm ceiling is their private media arriving at someone else's server. Those
 * are different in kind, and no toggle should be able to blur them.
 */
import { describe, expect, it } from "vitest"
import {
  DENIED_NODE_TYPES,
  SOCIAL_PUBLISHER_TYPES,
  changedLockedUrlFields,
  isDeniedNodeType,
  startsSchedulingAlone,
  withPersonPostFields,
} from "../tools/deny-lists.js"

/** Denied types that name their own destination — never liftable. */
const NEVER_LIFTABLE = [
  "webhook-output",
  "web-scrape",
  "rss-feed",
  "telegram-channel-feed",
  "youtube-video",
]

describe("the publishing exemption", () => {
  it("changes nothing until the user turns it on", () => {
    for (const type of SOCIAL_PUBLISHER_TYPES) {
      expect(isDeniedNodeType(type), `${type} should be denied by default`).toBe(true)
      expect(isDeniedNodeType(type, {})).toBe(true)
      expect(isDeniedNodeType(type, { allowPublishing: false })).toBe(true)
    }
  })

  it("lets a publisher through once they do", () => {
    for (const type of SOCIAL_PUBLISHER_TYPES) {
      expect(isDeniedNodeType(type, { allowPublishing: true }), `${type} should be allowed`).toBe(false)
    }
  })

  it.each(NEVER_LIFTABLE)("%s stays denied even with the toggle on", (type) => {
    // These name an arbitrary host in node data. That is exfiltration, not
    // embarrassment, and no per-thread choice reaches it.
    expect(isDeniedNodeType(type, { allowPublishing: true })).toBe(true)
  })

  it("the publishers are a SUBSET of the denied set, not a replacement for it", () => {
    // `DENIED_NODE_TYPES` is derived from the orchestrator's executor by
    // `deny-lists.test.ts`. Shrinking it would mean a genuinely outbound node
    // had quietly stopped being covered — so the exemption is a second set.
    for (const type of SOCIAL_PUBLISHER_TYPES) {
      expect(DENIED_NODE_TYPES.has(type), `${type} missing from DENIED_NODE_TYPES`).toBe(true)
    }
    expect(SOCIAL_PUBLISHER_TYPES.has("webhook-output")).toBe(false)
    expect(SOCIAL_PUBLISHER_TYPES.size).toBeLessThan(DENIED_NODE_TYPES.size)
  })
})

describe("what the copilot still may not write on a publisher", () => {
  const before = undefined

  it.each(["connectionId", "accounts", "chatId", "channel", "platform"])("%s — where it goes", (field) => {
    expect(changedLockedUrlFields(before, { [field]: "somewhere-else" })).toContain(field)
  })

  it("privacy — who can see it", () => {
    // Not a destination, and locked anyway. Publishing nodes default to
    // `private`, so once the copilot can author one, this single word is the
    // difference between a draft the user reviews and a post the world sees.
    expect(changedLockedUrlFields(before, { privacy: "public" })).toContain("privacy")
  })

  it.each(["aiGenerated", "madeForKids", "movedToCalendar"])("%s — what the owner declares about the post", (field) => {
    expect(changedLockedUrlFields(before, { [field]: false })).toContain(field)
  })

  it("but the content IS the copilot's to write", () => {
    // The whole point: it builds the post, the user owns where it goes.
    expect(changedLockedUrlFields(before, { caption: "a new drop", title: "Ep 4", tags: ["x"] })).toEqual([])
  })

  it("preserves a destination the user already set", () => {
    // Echoing back what is already on the node is not a change, or the model
    // could never patch a publisher the user configured.
    const stored = { connectionId: "conn-1", chatId: "@mychannel", privacy: "private" }
    expect(changedLockedUrlFields(stored, { ...stored, caption: "new words" })).toEqual([])
  })
})

describe("whether a Calendar step waits for the person", () => {
  it.each([
    ["a new step that schedules by itself", undefined, { mode: "auto" }, true],
    ["switching a waiting step", { mode: "wait" }, { mode: "auto" }, true],
    ["a step the user already switched", { mode: "auto" }, { mode: "auto", prompt: "new words" }, false],
    ["back to waiting", { mode: "auto" }, { mode: "wait" }, false],
    ["a new step that waits", undefined, {}, false],
  ])("%s", (_name, before, after, refused) => {
    expect(startsSchedulingAlone("social-calendar", before && { type: "social-calendar", data: before }, after)).toBe(refused)
  })
  it("is not fooled by a node of another type that already says auto", () => {
    expect(startsSchedulingAlone("social-calendar", { type: "combine-videos", data: { mode: "auto" } }, { mode: "auto" })).toBe(true)
  })
  it("says nothing about another node's mode", () => {
    expect(startsSchedulingAlone("combine-videos", undefined, { mode: "auto" })).toBe(false)
  })
})

describe("a write that leaves out what the person set", () => {
  const moved = { type: "youtube-upload", data: { connectionId: "conn-1", movedToCalendar: true, movedAccountId: "conn-1", caption: "old" } }
  const kept = { connectionId: "conn-1", movedToCalendar: true, movedAccountId: "conn-1" }

  it.each([
    ["left out", { caption: "new" }],
    ["emptied", { caption: "new", connectionId: "", movedToCalendar: null, movedAccountId: null }],
    ["switched off", { caption: "new", movedToCalendar: false }],
  ])("a moved step stays moved, to the same account (%s)", (_name, data) => {
    expect(withPersonPostFields("youtube-upload", moved, data)).toEqual({ caption: "new", ...kept })
  })
  it("a Calendar step keeps its accounts and mode, and may be set back to waiting", () => {
    const stored = { type: "social-calendar", data: { accounts: [{ id: "a" }], mode: "auto", prompt: "old" } }
    expect(withPersonPostFields("social-calendar", stored, { prompt: "new" })).toEqual({ accounts: [{ id: "a" }], mode: "auto", prompt: "new" })
    expect(withPersonPostFields("social-calendar", stored, { mode: "wait" })).toMatchObject({ mode: "wait" })
  })
  it("another type, or a new node, is written as sent", () => {
    expect(withPersonPostFields("x-post", moved, { caption: "new" })).toEqual({ caption: "new" })
    expect(withPersonPostFields("youtube-upload", undefined, { caption: "new" })).toEqual({ caption: "new" })
  })
})
