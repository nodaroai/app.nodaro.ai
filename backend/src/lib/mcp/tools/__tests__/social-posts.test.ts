import { describe, expect, it } from "vitest"
import Fastify from "fastify"
import type { Scope } from "../../../scopes.js"
import { newSession } from "../../session.js"
import { registerSocialPostTools } from "../social-posts.js"
import { buildServer, callTool, listTools } from "./_helpers.js"

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
const [YOUTUBE, X, TIKTOK, INSTAGRAM, BROKEN, TELEGRAM, POST] = [1, 2, 3, 4, 5, 6, 7].map(id) as [string, string, string, string, string, string, string]
const AT = "2027-01-10T18:00:00+02:00"
const VIDEO = "https://cdn.example/v.mp4"

const account = (accountId: string, platform: string, reconnect = false) => ({
  id: accountId, platform, platform_username: "maker", display_name: null, reconnect_needed: reconnect, posting_hours: [{ days: [0, 2], time: "18:00" }],
})
const ACCOUNTS = [account(YOUTUBE, "youtube"), account(X, "x"), account(TIKTOK, "tiktok"), account(INSTAGRAM, "instagram"), account(BROKEN, "linkedin", true), account(TELEGRAM, "telegram")]

interface Sent { method: string; url: string; user: unknown; body?: Record<string, any> }

function setup(opts: { scopes?: Scope[]; posts?: Array<Record<string, unknown>>; failWith?: { status: number; code: string }; noTime?: boolean } = {}) {
  const fastify = Fastify()
  const writes: Sent[] = []
  const reads: Sent[] = []
  const row = (post: Record<string, any>) => ({
    id: POST, connection_id: post.connectionId, platform: "x", status: post.status, scheduled_at: post.scheduledAt ?? null, payload: { caption: post.caption }, media: post.media ?? [], platform_post_url: null, last_error: null,
  })
  const note = (list: Sent[], req: any) => list.push({ method: req.method, url: req.url, user: req.headers["x-internal-user-id"], body: req.body })
  fastify.get("/v1/social/connections", async (req) => (note(reads, req), { connections: ACCOUNTS }))
  fastify.get("/v1/social/connections/:id/recommended-time", async (req) => {
    note(reads, req)
    const days = ["2027-01-12T17:00:00.000Z", "2027-01-13T17:00:00.000Z"]
    return { recommendation: opts.noTime ? null : { scheduledAt: days[0], days, timeZone: "America/Chicago" } }
  })
  fastify.get("/v1/social/scheduled-posts", async (req) => {
    note(reads, req)
    const { status } = req.query as { status?: string }
    return { scheduledPosts: (opts.posts ?? []).filter((p) => !status || p.status === status) }
  })
  const write = (answer: (body: any) => unknown) => async (req: any, reply: any) => {
    note(writes, req)
    if (opts.failWith) return reply.status(opts.failWith.status).send({ error: { code: opts.failWith.code, message: "why" } })
    return answer(req.body)
  }
  fastify.post("/v1/social/scheduled-posts", write((b) => ({ scheduledPost: row(b) })))
  fastify.post("/v1/social/scheduled-posts/batch", write((b) => ({ groupId: "g", scheduledPosts: b.posts.map(row) })))
  fastify.patch("/v1/social/scheduled-posts/:id", write((b) => ({ scheduledPost: row({ status: "queued", ...b }) })))
  fastify.delete("/v1/social/scheduled-posts/:id", write(() => ({ success: true })))
  const server = buildServer()
  registerSocialPostTools({ server, session: newSession({ userId: "u1", scopes: opts.scopes ?? ["assets:read", "workflows:execute"], clientName: "Claude" }), fastify })
  const call = async (name: string, args: unknown) => {
    const res = await callTool(server, name, args)
    return { isError: Boolean(res.isError), text: JSON.stringify(res.content) }
  }
  return { server, call, writes, reads }
}

const waiting = (over: Record<string, unknown> = {}) => ({
  id: POST, connection_id: X, platform: "x", status: "queued", scheduled_at: AT, payload: { caption: "old" }, media: [], platform_post_url: null, last_error: null, ...over,
})

describe("social MCP tools", () => {
  it("are listed by the scopes a connected agent already has", async () => {
    const names = async (scopes: Scope[]) => (await listTools(setup({ scopes }).server)).map((t) => t.name).sort()
    expect(await names(["assets:write", "jobs:read"])).toEqual([])
    expect(await names(["workflows:execute"])).toEqual([])
    expect(await names(["assets:read"])).toEqual(["list_social_accounts", "list_social_posts", "recommend_social_times"])
    expect(await names(["assets:read", "workflows:execute"])).toHaveLength(6)
  })

  it("recommends each account's time and its other days, by the audience's clock, and saves nothing", async () => {
    const { call, reads, writes } = setup()
    const { text } = await call("recommend_social_times", { accounts: [YOUTUBE, X, TELEGRAM], audience: "US-TX", vertical: true })
    expect(text).toContain("recommended: Tue 2027-01-12T11:00-06:00")
    expect(text).toContain("other days: Wed 2027-01-13T11:00-06:00")
    expect(text).toContain("no recommended hours for this network")
    expect(reads.map((read) => read.url).filter((url) => url.includes("recommended-time"))).toEqual([
      `/v1/social/connections/${YOUTUBE}/recommended-time?country=US-TX&action=upload-short`,
      expect.stringContaining(`/v1/social/connections/${X}/recommended-time?country=US-TX`),
    ])
    expect(writes).toEqual([])
    expect((await call("recommend_social_times", { accounts: [X], audience: "Texas" })).isError).toBe(true)
  })

  it("saves each account at its own recommended time, for New York unless told otherwise", async () => {
    const { call, writes } = setup()
    await call("save_social_post", { accounts: [X], text: "Hi", recommended_time: true, schedule: true })
    expect(writes[0]!.body).toMatchObject({ connectionId: X, status: "queued", scheduledAt: "2027-01-12T17:00:00.000Z", timeChoice: "recommended_48h", audienceCountry: "US-NY" })
    expect((await call("save_social_post", { accounts: [X], text: "Hi", recommended_time: true, scheduled_at: AT })).isError).toBe(true)
    const full = setup({ noTime: true })
    expect((await full.call("save_social_post", { accounts: [X], text: "Hi", recommended_time: true })).text).toContain("no free recommended time")
    expect([writes.length, full.writes.length]).toEqual([1, 0])
  })

  it("lists the accounts, as the session's user", async () => {
    const { call, reads } = setup()
    const { text } = await call("list_social_accounts", {})
    expect(text).toContain(YOUTUBE)
    expect(text).toContain("must be connected again")
    expect(text).toContain("18:00 on days 0,2")
    expect(reads[0]!.user).toBe("u1")
  })

  it("lists posts with the filters given", async () => {
    const { call, reads } = setup({ posts: [waiting()] })
    expect((await call("list_social_posts", { status: "queued" })).text).toContain(POST)
    expect(reads[0]!.url).toBe("/v1/social/scheduled-posts?limit=30&status=queued")
    expect((await call("list_social_posts", { status: "draft", undated: true })).text).toContain("No posts match")
  })

  it("saves a DRAFT unless the call says to schedule", async () => {
    const { call, writes } = setup()
    const { text, isError } = await call("save_social_post", { accounts: [X], text: "hi", scheduled_at: AT })
    expect(isError).toBe(false)
    expect(text).toContain("DRAFT")
    expect(writes).toHaveLength(1)
    expect(writes[0]).toMatchObject({ url: "/v1/social/scheduled-posts", user: "u1", body: { connectionId: X, action: "post-tweet", status: "draft", scheduledAt: AT, caption: "hi", aiGenerated: true } })
  })

  it("schedules when told, and says it will publish by itself", async () => {
    const { call, writes } = setup()
    expect((await call("save_social_post", { accounts: [X], text: "hi", scheduled_at: AT, schedule: true })).text).toContain("SCHEDULED")
    expect(writes[0]!.body).toMatchObject({ status: "queued" })
  })

  it("invites collaborators on the Instagram post only", async () => {
    const { call, writes } = setup()
    await call("save_social_post", { accounts: [INSTAGRAM, X], text: "hi", image_url: VIDEO.replace(/\.\w+$/, ".png"), instagram_collaborators: ["dana"] })
    const posts = writes[0]!.body!.posts
    expect(posts[0]).toMatchObject({ action: "post-image", collaborators: ["dana"] })
    expect(posts[1]).not.toHaveProperty("collaborators")
  })

  it("discloses a paid promotion on X, and not where there is no such label here", async () => {
    const { call, writes } = setup()
    await call("save_social_post", { accounts: [INSTAGRAM, X], text: "hi", image_url: VIDEO.replace(/\.\w+$/, ".png"), paid_promotion: true })
    const posts = writes[0]!.body!.posts
    expect(posts[0]).not.toHaveProperty("paidPromotion")
    expect(posts[1]).toMatchObject({ paidPromotion: true })
  })

  it("sends a description and a thumbnail to YouTube alone", async () => {
    const { call, writes } = setup()
    const thumbnail = VIDEO.replace(/\.\w+$/, ".png")
    await call("save_social_post", { accounts: [YOUTUBE, INSTAGRAM], text: "hi", video_url: VIDEO, youtube_description: "Links", thumbnail_url: thumbnail })
    const posts = writes[0]!.body!.posts
    expect(posts[0]).toMatchObject({ caption: "hi", description: "Links", thumbnailUrl: thumbnail })
    expect(posts[1]).not.toHaveProperty("description")
    expect(posts[1]).not.toHaveProperty("thumbnailUrl")
  })

  it("adds a first comment on X alone, and shows and guards the one that waits", async () => {
    const { call, writes } = setup()
    await call("save_social_post", { accounts: [YOUTUBE, X], text: "hi", video_url: VIDEO, first_comment: "Link", first_comment_delay_minutes: 60 })
    const posts = writes[0]!.body!.posts
    expect(posts[0]).not.toHaveProperty("firstComment")
    expect(posts[1]).toMatchObject({ firstComment: "Link", firstCommentDelayMinutes: 60 })
    const later = setup({ posts: [waiting({ action: "first-comment", payload: { commentText: "Link" } })] })
    const { text } = await later.call("list_social_posts", {})
    expect(text).toContain("first comment of a published post")
    expect(text).toContain("text: Link")
    expect((await later.call("update_social_post", { post_id: POST, text: "other" })).isError).toBe(true)
    expect(later.writes).toEqual([])
  })

  it("saves several accounts together, each as its network names it", async () => {
    const { call, writes } = setup()
    await call("save_social_post", { accounts: [YOUTUBE, INSTAGRAM, TIKTOK, YOUTUBE], text: "First line\nmore", video_url: VIDEO, vertical: true, youtube_privacy: "private", ai_generated: false })
    expect(writes[0]!.url).toBe("/v1/social/scheduled-posts/batch")
    const posts = writes[0]!.body!.posts
    expect(posts.map((p: any) => p.action)).toEqual(["upload-short", "post-reel", "post-video"])
    expect(posts[0]).toMatchObject({ title: "First line", privacy: "private", aiGenerated: false, status: "draft", media: [{ type: "video", url: VIDEO }] })
    expect(posts[2]).not.toHaveProperty("tiktok")
  })

  it.each([
    ["a TikTok post", { accounts: [TIKTOK], text: "hi", video_url: VIDEO }, "own choices"],
    ["an account to connect again", { accounts: [BROKEN], text: "hi" }, "connected again"],
    ["too long a text", { accounts: [X], text: "x".repeat(281) }, "too long"],
    ["one bad account among good ones", { accounts: [X, TIKTOK], text: "hi", video_url: VIDEO }, "own choices"],
  ])("never schedules %s", async (_what, args, why) => {
    const { call, writes } = setup()
    const { text, isError } = await call("save_social_post", { ...args, scheduled_at: AT, schedule: true })
    expect(isError).toBe(true)
    expect(text).toContain(why)
    expect(writes).toEqual([])
  })

  it.each([
    ["scheduling with no time", { accounts: [X], text: "hi", schedule: true }, "scheduled_at"],
    ["two files", { accounts: [X], video_url: VIDEO, image_url: VIDEO }, "not both"],
    ["an account that is not the user's", { accounts: [id(9)], text: "hi" }, "no such connected account"],
    ["a network it does not know", { accounts: [TELEGRAM], text: "hi" }, "does not post to this network"],
    ["text alone where a file is needed", { accounts: [INSTAGRAM], text: "hi" }, "needs a video or a picture"],
    ["a picture where only a video fits", { accounts: [YOUTUBE], image_url: VIDEO }, "takes only videos"],
  ])("refuses %s and saves nothing", async (_what, args, why) => {
    const { call, writes } = setup()
    const { text, isError } = await call("save_social_post", args)
    expect(isError).toBe(true)
    expect(text).toContain(why)
    expect(writes).toEqual([])
  })

  it("says what to do on a server that cannot save it yet, and passes on any other refusal", async () => {
    expect((await setup({ failWith: { status: 503, code: "not_available_yet" } }).call("save_social_post", { accounts: [X], text: "hi" })).text).toContain("Give a scheduled_at")
    const other = await setup({ failWith: { status: 400, code: "validation_error" } }).call("save_social_post", { accounts: [X], text: "hi" })
    expect(other).toMatchObject({ isError: true })
    expect(other.text).toContain("why")
  })

  it("changes only what is given", async () => {
    const { call, writes } = setup({ posts: [waiting()] })
    expect((await call("update_social_post", { post_id: POST, text: "new" })).text).toContain("SCHEDULED")
    expect(writes).toEqual([expect.objectContaining({ method: "PATCH", url: `/v1/social/scheduled-posts/${POST}`, body: { caption: "new" } })])
  })

  it("replaces a YouTube post's own description with its new text, and titles an untitled one", async () => {
    const youtube = (payload: Record<string, unknown>) => setup({ posts: [waiting({ platform: "youtube", connection_id: YOUTUBE, payload })] })
    const described = youtube({ caption: "old", title: "Kept", description: "old words" })
    await described.call("update_social_post", { post_id: POST, text: "new" })
    expect(described.writes[0]!.body).toEqual({ caption: "new", description: "new" })
    const untitled = youtube({ caption: "", title: "" })
    await untitled.call("update_social_post", { post_id: POST, text: "First line\nmore" })
    expect(untitled.writes[0]!.body).toEqual({ caption: "First line\nmore", title: "First line" })
  })

  it("holds a post back, even one that could not be scheduled", async () => {
    const { call, writes } = setup({ posts: [waiting({ platform: "tiktok", connection_id: TIKTOK })] })
    expect((await call("update_social_post", { post_id: POST, schedule: false })).isError).toBe(false)
    expect(writes[0]!.body).toEqual({ status: "draft" })
  })

  it("moves a scheduled post on a network it does not write for", async () => {
    const { call, writes } = setup({ posts: [waiting({ platform: "telegram", connection_id: TELEGRAM })] })
    expect((await call("update_social_post", { post_id: POST, scheduled_at: AT })).isError).toBe(false)
    expect(writes[0]!.body).toEqual({ scheduledAt: AT })
  })

  it.each([
    ["rewrite a scheduled post on a network it does not write for", waiting({ platform: "telegram", connection_id: TELEGRAM }), { text: "new" }, "only moves"],
    ["schedule a draft on a network it does not write for", waiting({ platform: "telegram", connection_id: TELEGRAM, status: "draft" }), { schedule: true }, "only moves"],
    ["schedule a TikTok draft", waiting({ platform: "tiktok", connection_id: TIKTOK, status: "draft" }), { schedule: true }, "own choices"],
    ["make a scheduled post too long", waiting(), { text: "x".repeat(281) }, "too long"],
    ["schedule for an account that is gone", waiting({ connection_id: null, status: "draft" }), { schedule: true }, "connected again"],
    ["change a published post", waiting({ status: "published" }), { text: "new" }, "cannot be changed"],
    ["change nothing", waiting(), {}, "Nothing to change"],
  ])("does not %s", async (_what, post, args, why) => {
    const { call, writes } = setup({ posts: [post] })
    const { text, isError } = await call("update_social_post", { post_id: POST, ...args })
    expect(isError).toBe(true)
    expect(text).toContain(why)
    expect(writes).toEqual([])
  })

  it("cancels by id", async () => {
    const { call, writes } = setup()
    expect((await call("cancel_social_post", { post_id: POST })).text).toContain("Canceled")
    expect(writes[0]).toMatchObject({ method: "DELETE", url: `/v1/social/scheduled-posts/${POST}` })
  })
})
