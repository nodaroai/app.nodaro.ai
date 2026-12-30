/** Drafts, batches and whose file or account a scheduled post may name. */
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const MINE = "11111111-1111-4111-8111-111111111111"
const MINE_TOO = "22222222-2222-4222-8222-222222222222"
const THEIRS = "33333333-3333-4333-8333-333333333333"

type Row = Record<string, unknown>
let inserted: Row | Row[] | undefined
let updated: Row | undefined
let updateFilters: Array<[string, unknown]> = []
let existing: Row | null = null
let updateHits = true

vi.mock("../../lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      let ids: string[] = []
      const filters: Array<[string, unknown]> = []
      const answer = () => {
        if (table === "social_connections") {
          return [{ id: MINE, platform: "x" }, { id: MINE_TOO, platform: "instagram" }].filter((c) => ids.includes(c.id))
        }
        if (updated) {
          updateFilters = filters
          return updateHits ? [{ id: "sp-1", ...updated }] : []
        }
        return inserted ?? []
      }
      const query: Record<string, unknown> = {}
      return Object.assign(query, {
        select: () => query,
        eq: (column: string, value: unknown) => { filters.push([column, value]); return query },
        in: (_column: string, values: string[]) => { ids = values; return query },
        insert: (row: Row | Row[]) => { inserted = row; return query },
        update: (row: Row) => { updated = row; return query },
        single: async () => ({ data: inserted, error: null }),
        maybeSingle: async () => ({ data: existing, error: null }),
        then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: answer(), error: null }).then(resolve),
      })
    },
  },
}))
vi.mock("../../lib/key-ownership.js", () => ({
  keysProvablyOwnedBy: async (_user: string, keys: string[]) => new Set(keys.filter((key) => !key.includes("someone-else"))),
}))
vi.mock("../../lib/storage.js", () => ({ r2Url: (key: string) => `https://media.test/${key}`, r2KeyFromOurUrl: (url: string) => (url.startsWith("https://media.test/") ? url.slice(19) : null) }))
vi.mock("../../services/social/tiktok-plan.js", () => ({ tiktokPlanProblem: async () => null }))
vi.mock("../../services/social/providers/registry.js", () => ({ getProvider: () => ({}) }))

import { setSocialCalendarReadyForTests } from "../../lib/social-calendar-column.js"
import { scheduledPostsRoutes } from "../scheduled-posts.js"

const soon = () => new Date(Date.now() + 3_600_000).toISOString()
const past = () => new Date(Date.now() - 3_600_000).toISOString()

let app: FastifyInstance
beforeEach(async () => {
  inserted = undefined
  updated = undefined
  updateFilters = []
  existing = null
  updateHits = true
  setSocialCalendarReadyForTests(true)
  app = Fastify({ logger: false })
  app.addHook("onRequest", async (req) => { (req as { userId?: string }).userId = "u1" })
  await app.register(scheduledPostsRoutes)
})
afterEach(() => app.close())

const send = (method: "POST" | "PATCH", url: string, payload: Row) =>
  app.inject({ method, url: `/v1/social/scheduled-posts${url}`, payload })
const row = (over: Row = {}): Row => ({
  connection_id: MINE_TOO, platform: "instagram", action: "post-reel", payload: { caption: "Hi" }, media: [], scheduled_at: null, status: "draft", ...over,
})

describe("a draft", () => {
  it("is saved without a date and without media", async () => {
    const res = await send("POST", "", { connectionId: MINE_TOO, action: "post-reel", status: "draft", caption: "Later" })
    expect(res.statusCode).toBe(201)
    expect(inserted).toMatchObject({ status: "draft", scheduled_at: null, media: [], payload: { caption: "Later" } })
  })

  it("without a date waits for the database to allow it", async () => {
    setSocialCalendarReadyForTests(false)
    const res = await send("POST", "", { connectionId: MINE, action: "post-text", status: "draft" })
    expect(res.statusCode).toBe(503)
    expect(inserted).toBeUndefined()
  })

  it("cannot be scheduled until it is complete", async () => {
    existing = row()
    expect((await send("PATCH", "/sp-1", { status: "queued" })).json().error.message).toContain("scheduledAt")
    expect((await send("PATCH", "/sp-1", { status: "queued", scheduledAt: soon() })).json().error.message).toContain("requires media")
    expect(updated).toBeUndefined()
  })

  it("is scheduled once it is complete, and its old error is cleared", async () => {
    existing = row({ media: [{ type: "video", r2Key: "videos/a.mp4" }] })
    expect((await send("PATCH", "/sp-1", { status: "queued", scheduledAt: soon() })).statusCode).toBe(200)
    expect(updated).toMatchObject({ status: "queued", last_error: null, payload: { caption: "Hi" } })
  })

  it("whose account was disconnected needs an account first", async () => {
    existing = row({ connection_id: null, platform: "x", action: "post-text", scheduled_at: soon() })
    expect((await send("PATCH", "/sp-1", { status: "queued" })).json().error.code).toBe("not_connected")
    expect((await send("PATCH", "/sp-1", { status: "queued", connectionId: MINE })).statusCode).toBe(200)
    expect(updated).toMatchObject({ connection_id: MINE, status: "queued" })
  })

  it("whose date passed can still be edited, not scheduled", async () => {
    existing = row({ connection_id: MINE, platform: "x", action: "post-text", scheduled_at: past() })
    expect((await send("PATCH", "/sp-1", { caption: "New" })).statusCode).toBe(200)
    updated = undefined
    expect((await send("PATCH", "/sp-1", { status: "queued" })).statusCode).toBe(400)
  })
})

describe("a YouTube thumbnail", () => {
  const mine = "https://media.test/images/t.png"

  it.each([["someone else's file", "https://media.test/someone-else/t.png"], ["an outside link", "https://outside.test/t.png"]])("that is %s is refused, new or changed", async (_what, thumbnailUrl) => {
    existing = row()
    for (const res of [
      await send("POST", "", { connectionId: MINE, action: "upload-video", status: "draft", thumbnailUrl }),
      await send("POST", "/batch", { posts: [{ connectionId: MINE, action: "upload-video", status: "draft", thumbnailUrl }] }),
      await send("PATCH", "/sp-1", { thumbnailUrl }),
    ]) {
      expect(res.statusCode).toBe(400)
      expect(res.json().error.message).toContain("thumbnailUrl")
    }
    expect([inserted, updated]).toEqual([undefined, undefined])
  })

  it("is saved, kept by a change that does not name it, and taken off by null", async () => {
    await send("POST", "", { connectionId: MINE, action: "upload-video", status: "draft", thumbnailUrl: mine })
    expect(inserted).toMatchObject({ payload: { thumbnailUrl: mine } })
    existing = row({ payload: { caption: "Hi", thumbnailUrl: mine } })
    await send("PATCH", "/sp-1", { caption: "New" })
    expect(updated).toMatchObject({ payload: { thumbnailUrl: mine } })
    await send("PATCH", "/sp-1", { thumbnailUrl: null })
    expect(updated).toMatchObject({ payload: { caption: "Hi", thumbnailUrl: null } })
  })
})

describe("a post that will publish", () => {
  it("needs a date", async () => {
    expect((await send("POST", "", { connectionId: MINE, action: "post-text" })).statusCode).toBe(400)
  })

  it("is not edited once the worker claimed it", async () => {
    existing = row({ status: "publishing" })
    expect((await send("PATCH", "/sp-1", { caption: "x" })).statusCode).toBe(409)
    existing = row()
    updateHits = false
    expect((await send("PATCH", "/sp-1", { caption: "x" })).statusCode).toBe(409)
    expect(updateFilters).toContainEqual(["status", "draft"])
  })
})

describe("whose it is", () => {
  it("refuses another person's file, on a new post and on an edit", async () => {
    const media = [{ type: "photo", r2Key: "images/someone-else.png" }]
    expect((await send("POST", "", { connectionId: MINE, action: "post-tweet", status: "draft", media })).statusCode).toBe(400)
    existing = row()
    expect((await send("PATCH", "/sp-1", { media })).statusCode).toBe(400)
    expect(inserted).toBeUndefined()
    expect(updated).toBeUndefined()
  })

  it("refuses another person's account", async () => {
    const res = await send("POST", "", { connectionId: THEIRS, action: "post-text", scheduledAt: soon() })
    expect(res.json().error.code).toBe("not_connected")
  })
})

describe("a batch", () => {
  const text = { connectionId: MINE, action: "post-text", caption: "Hi" }

  it("saves each account's own time and text under one group", async () => {
    const [a, b] = [soon(), new Date(Date.now() + 7_200_000).toISOString()]
    const res = await send("POST", "/batch", {
      posts: [{ ...text, scheduledAt: a }, { connectionId: MINE_TOO, action: "post-reel", caption: "Reel", scheduledAt: b, media: [{ type: "video", r2Key: "videos/a.mp4" }] }],
    })
    expect(res.statusCode).toBe(201)
    const { groupId } = res.json()
    expect(inserted).toMatchObject([
      { group_id: groupId, platform: "x", scheduled_at: a, payload: { caption: "Hi" } },
      { group_id: groupId, platform: "instagram", scheduled_at: b, payload: { caption: "Reel" } },
    ])
  })

  it("saves nothing when one post is refused, and names it", async () => {
    const res = await send("POST", "/batch", { posts: [{ ...text, scheduledAt: soon() }, { ...text, scheduledAt: past() }] })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.index).toBe(1)
    expect(inserted).toBeUndefined()
  })
})

describe("a first comment", () => {
  const post = (over: Row = {}) => send("POST", "", { connectionId: MINE, action: "post-tweet", scheduledAt: soon(), caption: "Hi", ...over })

  it("is saved with its post, and its delay is whole minutes up to 30 days", async () => {
    expect((await post({ firstComment: "more", firstCommentDelayMinutes: 43_200 })).statusCode).toBe(201)
    expect(inserted).toMatchObject({ payload: { firstComment: "more", firstCommentDelayMinutes: 43_200 } })
    for (const firstCommentDelayMinutes of [-1, 1.5, 43_201]) {
      expect((await post({ firstComment: "more", firstCommentDelayMinutes })).statusCode).toBe(400)
    }
  })

  it("is refused on a network that takes none", async () => {
    const res = await post({ connectionId: MINE_TOO, action: "post-reel", media: [{ type: "video", r2Key: "videos/a.mp4" }], firstComment: "more" })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toMatch(/X and LinkedIn only/)
  })

  it("cannot be created or edited by a request, only cancelled", async () => {
    expect((await post({ action: "first-comment" })).statusCode).toBe(400)
    expect((await send("PATCH", "/sp-1", { action: "first-comment" })).statusCode).toBe(400)
    existing = row({ connection_id: MINE, platform: "x", action: "first-comment", payload: { commentText: "more", targetPostId: "1" }, status: "queued", scheduled_at: soon() })
    const res = await send("PATCH", "/sp-1", { caption: "other", action: "post-tweet" })
    expect(res.statusCode).toBe(409)
    expect(updated).toBeUndefined()
    expect((await app.inject({ method: "DELETE", url: "/v1/social/scheduled-posts/sp-1" })).statusCode).toBe(200)
    expect(updated).toMatchObject({ status: "canceled" })
  })
})
