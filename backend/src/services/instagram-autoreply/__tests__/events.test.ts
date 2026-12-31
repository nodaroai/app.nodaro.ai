import { describe, it, expect } from "vitest"
import { fieldOf, parseWebhookDelivery } from "../events.js"

const ACCOUNT = "17841400000000001"

describe("parseWebhookDelivery", () => {
  it("reads a comment change (comment_id form)", () => {
    const events = parseWebhookDelivery({
      object: "instagram",
      entry: [{ id: ACCOUNT, time: 1, changes: [{ field: "comments", value: { comment_id: "c1", text: "Send me the LINK", from: { id: "u1", username: "dana" }, media: { id: "m1" } } }] }],
    })
    expect(events).toEqual([
      { kind: "comment", key: `comment:${ACCOUNT}:c1`, igAccountId: ACCOUNT, commentId: "c1", text: "Send me the LINK", fromId: "u1", fromUsername: "dana", mediaId: "m1", live: false },
    ])
    expect(fieldOf(events[0]!)).toBe("comments")
  })

  it("reads the id form, a reply's parent and a live comment", () => {
    const [event] = parseWebhookDelivery({
      object: "instagram",
      entry: [{ id: ACCOUNT, changes: [{ field: "live_comments", value: { id: "c2", text: "hi", from: { id: "u2" }, parent_id: "c1" } }] }],
    })
    expect(event).toMatchObject({ kind: "comment", commentId: "c2", parentId: "c1", live: true })
    expect(fieldOf(event!)).toBe("live_comments")
  })

  it("reads messages, echoes and postbacks", () => {
    const events = parseWebhookDelivery({
      object: "instagram",
      entry: [{
        id: ACCOUNT,
        messaging: [
          { sender: { id: "u3" }, recipient: { id: ACCOUNT }, timestamp: 1000, message: { mid: "m-1", text: "price?" } },
          { sender: { id: ACCOUNT }, recipient: { id: "u3" }, timestamp: 1001, message: { mid: "m-2", text: "ours", is_echo: true } },
          { sender: { id: "u3" }, recipient: { id: ACCOUNT }, timestamp: 1002, postback: { mid: "m-3", title: "Yes", payload: "YES" } },
          { sender: { id: "u3" }, recipient: { id: ACCOUNT }, timestamp: 1003, message: { mid: "m-4", is_deleted: true } },
        ],
      }],
    })
    expect(events.map((e) => e.kind)).toEqual(["message", "message", "postback"])
    expect(events[0]).toMatchObject({ senderId: "u3", text: "price?", echo: false, timestampMs: 1000, key: `message:${ACCOUNT}:m-1` })
    expect(events[1]).toMatchObject({ echo: true })
    expect(events[2]).toMatchObject({ title: "Yes", payload: "YES", key: `postback:${ACCOUNT}:m-3` })
  })

  it("skips anything that is not an Instagram event it can act on", () => {
    expect(parseWebhookDelivery({ object: "page", entry: [{ id: "1" }] })).toEqual([])
    expect(parseWebhookDelivery(null)).toEqual([])
    expect(parseWebhookDelivery({ object: "instagram", entry: [{ id: ACCOUNT, changes: [{ field: "mentions", value: { comment_id: "x" } }] }] })).toEqual([])
    expect(parseWebhookDelivery({ object: "instagram", entry: [{ id: ACCOUNT, changes: [{ field: "comments", value: { text: "no id" } }] }] })).toEqual([])
  })
})
