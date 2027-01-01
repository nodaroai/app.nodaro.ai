import { describe, it, expect } from "vitest"
import { isOwnFacebookEvent, parseFacebookDelivery } from "../facebook-events.js"
import { eventAccountId, eventField, isFacebookEvent, parseDelivery } from "../delivery.js"

const PAGE = "1001"

const feed = (value: Record<string, unknown>) => ({ object: "page", entry: [{ id: PAGE, time: 1, changes: [{ field: "feed", value }] }] })
const comment = (over: Record<string, unknown> = {}) => ({
  item: "comment", verb: "add", comment_id: "1001_5_77", post_id: "1001_5", parent_id: "1001_5",
  message: "send the GUIDE", from: { id: "u1", name: "Dana" }, created_time: 1, ...over,
})

describe("parseFacebookDelivery", () => {
  it("reads a new comment under a Page post", () => {
    expect(parseFacebookDelivery(feed(comment()))).toEqual([
      { kind: "fb_comment", key: `fb_comment:${PAGE}:1001_5_77`, pageId: PAGE, commentId: "1001_5_77", postId: "1001_5", text: "send the GUIDE", fromId: "u1", fromName: "Dana" },
    ])
  })

  it("marks a reply to another comment, not one straight under the post", () => {
    const [reply] = parseFacebookDelivery(feed(comment({ parent_id: "1001_5_70" })))
    expect(reply).toMatchObject({ parentId: "1001_5_70" })
    const [top] = parseFacebookDelivery(feed(comment()))
    expect(top).not.toHaveProperty("parentId")
  })

  it("skips edits, removals, likes, posts and other fields", () => {
    expect(parseFacebookDelivery(feed(comment({ verb: "edited" })))).toEqual([])
    expect(parseFacebookDelivery(feed(comment({ verb: "remove" })))).toEqual([])
    expect(parseFacebookDelivery(feed({ item: "reaction", verb: "add", from: { id: "u1" } }))).toEqual([])
    expect(parseFacebookDelivery(feed({ item: "status", verb: "add", post_id: "1001_6", from: { id: PAGE } }))).toEqual([])
    expect(parseFacebookDelivery({ object: "page", entry: [{ id: PAGE, changes: [{ field: "ratings", value: comment() }] }] })).toEqual([])
    expect(parseFacebookDelivery(feed(comment({ comment_id: undefined })))).toEqual([])
  })

  it("keeps a comment Meta sent without its words or author, to be read from Graph", () => {
    // Seen live: a comment under a Page reel arrived with no `message`.
    const [bare] = parseFacebookDelivery(feed(comment({ message: undefined, from: undefined })))
    expect(bare).toMatchObject({ kind: "fb_comment", commentId: "1001_5_77", text: "", fromId: "" })
    expect(bare).not.toHaveProperty("fromName")
    expect(isOwnFacebookEvent(bare!)).toBe(false)
  })

  it("reads Messenger messages and echoes, keyed by the message id alone", () => {
    const events = parseFacebookDelivery({
      object: "page",
      entry: [{
        id: PAGE, time: 1,
        messaging: [
          { sender: { id: "psid-1" }, recipient: { id: PAGE }, timestamp: 1000, message: { mid: "m.1", text: "price?" } },
          { sender: { id: PAGE }, recipient: { id: "psid-1" }, timestamp: 1001, message: { mid: "m.2", text: "Here", is_echo: true } },
          { sender: { id: "psid-1" }, recipient: { id: PAGE }, timestamp: 1002, message: { mid: "m.3", is_deleted: true } },
          { sender: { id: "psid-1" }, recipient: { id: PAGE }, timestamp: 1003, read: { watermark: 1 } },
        ],
      }],
    })
    expect(events).toEqual([
      { kind: "fb_message", key: "fb_message:m.1", pageId: PAGE, senderId: "psid-1", mid: "m.1", text: "price?", echo: false, timestampMs: 1000 },
      { kind: "fb_message", key: "fb_message:m.2", pageId: PAGE, senderId: PAGE, mid: "m.2", text: "Here", echo: true, timestampMs: 1001 },
    ])
  })

  it("reads nothing from another object or a broken body", () => {
    expect(parseFacebookDelivery({ object: "instagram", entry: [] })).toEqual([])
    expect(parseFacebookDelivery(null)).toEqual([])
    expect(parseFacebookDelivery({ object: "page", entry: "x" })).toEqual([])
  })

  it("knows the Page's own comments and messages", () => {
    const [own] = parseFacebookDelivery(feed(comment({ from: { id: PAGE, name: "Me" } })))
    expect(isOwnFacebookEvent(own!)).toBe(true)
    const [theirs] = parseFacebookDelivery(feed(comment()))
    expect(isOwnFacebookEvent(theirs!)).toBe(false)
  })
})

describe("parseDelivery", () => {
  it("reads both objects the one webhook address receives", () => {
    const [fb] = parseDelivery(feed(comment()))
    expect(fb && isFacebookEvent(fb)).toBe(true)
    expect(eventField(fb!)).toBe("feed")
    expect(eventAccountId(fb!)).toBe(PAGE)

    const [ig] = parseDelivery({
      object: "instagram",
      entry: [{ id: "ig-1", messaging: [{ sender: { id: "u" }, recipient: { id: "ig-1" }, timestamp: 1, message: { mid: "m-9", text: "hi" } }] }],
    })
    expect(ig && isFacebookEvent(ig)).toBe(false)
    expect(eventField(ig!)).toBe("messages")
    expect(eventAccountId(ig!)).toBe("ig-1")
    expect(parseDelivery({ object: "user", entry: [] })).toEqual([])
  })

  it("keys an Instagram message by its id alone, so a Page-routed copy is the same event", () => {
    const body = (entryId: string) => ({
      object: "instagram",
      entry: [{ id: entryId, messaging: [{ sender: { id: "u" }, recipient: { id: "ig-1" }, timestamp: 1, message: { mid: "m-9", text: "hi" } }] }],
    })
    expect(parseDelivery(body("ig-1"))[0]!.key).toBe(parseDelivery(body("page-1"))[0]!.key)
  })
})
