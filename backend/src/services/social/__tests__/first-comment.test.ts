/** A post's first comment waits as its own row, saved once, and never costs the published post anything. */
import { beforeEach, describe, expect, it, vi } from "vitest"

const inserted: Array<Record<string, unknown>> = []
let answer: { error: { code?: string; message: string } | null } = { error: null }
let throws = false
vi.mock("../../../lib/supabase.js", () => ({
  supabase: {
    from: () => ({
      insert: async (row: Record<string, unknown>) => {
        if (throws) throw new Error("down")
        inserted.push(row)
        return answer
      },
    }),
  },
}))

import { VALID_ACTIONS } from "../actions.js"
import { firstCommentId, isCharged, saveFirstComment, type PublishedPost } from "../first-comment.js"

const PUBLISHED = new Date("2027-01-10T10:00:00Z")
const post = (over: Partial<PublishedPost> = {}) =>
  saveFirstComment({
    userId: "u1", connectionId: "c1", platform: "x", parentId: "sp-1", parentPostId: "sp-1",
    platformPostId: "99", platformPostUrl: "https://x.com/i/status/99", publishedAt: PUBLISHED, text: " Link: https://a.test ", ...over,
  })

beforeEach(() => {
  inserted.length = 0
  answer = { error: null }
  throws = false
  vi.spyOn(console, "error").mockImplementation(() => {})
})

describe("saveFirstComment", () => {
  it("waits from the moment the post went out, under that post, and never holds a caption", async () => {
    expect(await post({ delayMinutes: 90 })).toBeNull()
    expect(inserted).toEqual([{
      id: firstCommentId("sp-1"), user_id: "u1", connection_id: "c1", platform: "x", action: "first-comment", media: [],
      payload: { commentText: "Link: https://a.test", targetPostId: "99", parentPostUrl: "https://x.com/i/status/99", parentPostId: "sp-1" },
      scheduled_at: "2027-01-10T11:30:00.000Z", status: "queued",
    }])
  })

  it("goes out right after the post unless told otherwise", async () => {
    await post()
    expect(inserted[0]!.scheduled_at).toBe(PUBLISHED.toISOString())
  })

  it("has one id per post, so saving it again changes nothing", async () => {
    expect(firstCommentId("sp-1")).toBe(firstCommentId("sp-1"))
    expect(firstCommentId("sp-1")).not.toBe(firstCommentId("sp-2"))
    expect(firstCommentId("sp-1")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    answer = { error: { code: "23505", message: "duplicate key" } }
    expect(await post()).toBeNull()
  })

  it("says so when it could not be saved, and never throws", async () => {
    answer = { error: { code: "08006", message: "down" } }
    expect(await post()).toMatch(/published, but its first comment could not be scheduled/)
    throws = true
    expect(await post()).toMatch(/could not be scheduled/)
  })

  it("cannot go under a post whose id the network did not give", async () => {
    expect(await post({ platformPostId: undefined })).toMatch(/could not be scheduled/)
    expect(inserted).toEqual([])
  })

  it("saves nothing without words, or on a network that takes none", async () => {
    expect(await post({ text: "  " })).toBeNull()
    expect(await post({ text: undefined })).toBeNull()
    expect(await post({ platform: "instagram" })).toBeNull()
    expect(inserted).toEqual([])
  })
})

it("is charged on X, free on LinkedIn, and every other publish is charged", () => {
  expect(isCharged("x", "first-comment")).toBe(true)
  expect(isCharged("linkedin", "first-comment")).toBe(false)
  expect(isCharged("linkedin", "post-text")).toBe(true)
})

it("cannot be named by a request", () => {
  expect(VALID_ACTIONS).not.toContain("first-comment")
})
