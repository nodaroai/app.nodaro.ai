/** Recommended times: asked for one's own account only, checked again on saving, and kept with the post. */
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const MINE = "11111111-1111-4111-8111-111111111111"
const THEIRS = "33333333-3333-4333-8333-333333333333"
const POST = "44444444-4444-4444-8444-444444444444"

type Row = Record<string, unknown>
let posts: Row[]
let accounts: Row[]
let failPosts = false

/** Two tables, with the filters these routes use really applied. */
vi.mock("../../lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      const rows = table === "social_connections" ? accounts : posts
      const tests: Array<(row: Row) => boolean> = []
      let patch: Row | null = null
      let added: Row[] | null = null
      const run = () => {
        if (failPosts && table === "scheduled_posts") return { data: null, error: { message: "down" } }
        if (added) {
          rows.push(...added)
          return { data: added, error: null }
        }
        const hit = rows.filter((row) => tests.every((test) => test(row)))
        if (patch) hit.forEach((row) => Object.assign(row, patch))
        return { data: hit, error: null }
      }
      const one = async () => { const { data, error } = run(); return { data: data?.[0] ?? null, error } }
      const query: Record<string, unknown> = {}
      const where = (test: (row: Row) => boolean) => { tests.push(test); return query }
      return Object.assign(query, {
        select: () => query, order: () => query, limit: () => query,
        eq: (c: string, v: unknown) => where((row) => row[c] === v),
        neq: (c: string, v: unknown) => where((row) => row[c] !== v),
        in: (c: string, v: unknown[]) => where((row) => v.includes(row[c])),
        gte: (c: string, v: string) => where((row) => String(row[c]) >= v),
        insert: (row: Row | Row[]) => { added = [row].flat().map((r, i) => ({ id: `new-${i}`, ...r })); return query },
        update: (row: Row) => { patch = row; return query },
        single: one, maybeSingle: one,
        then: (resolve: (v: unknown) => unknown) => Promise.resolve(run()).then(resolve),
      })
    },
  },
}))
vi.mock("../../services/social/providers/registry.js", () => ({ getProvider: () => ({}) }))

import { setSocialPostTimesReadyForTests } from "../../lib/social-post-times-column.js"
import { setSocialCalendarReadyForTests } from "../../lib/social-calendar-column.js"
import { SLOT_TABLE_VERSION } from "../../services/social/recommended-time/slots.js"
import { scheduledPostsRoutes } from "../scheduled-posts.js"
import { socialRecommendedTimeRoutes } from "../social-recommended-time.js"

const saved = (over: Row = {}): Row => ({
  id: POST, user_id: "u1", connection_id: MINE, platform: "x", action: "post-tweet", payload: { caption: "Hi" }, media: [], status: "queued", ...over,
})
let app: FastifyInstance
beforeEach(async () => {
  // Tuesday, 07:00 in New York: X's hour there is 11:00.
  vi.useFakeTimers({ now: new Date("2026-12-29T12:00Z"), toFake: ["Date"] })
  posts = []
  failPosts = false
  accounts = [{ id: MINE, user_id: "u1", platform: "x" }, { id: THEIRS, user_id: "u2", platform: "x" }]
  setSocialPostTimesReadyForTests(true)
  setSocialCalendarReadyForTests(true)
  app = Fastify({ logger: false })
  app.addHook("onRequest", async (req) => { (req as { userId?: string }).userId = "u1" })
  await app.register(scheduledPostsRoutes)
  await app.register(socialRecommendedTimeRoutes)
})
afterEach(() => { vi.useRealTimers(); return app.close() })

const NY_11 = "2026-12-29T16:00:00.000Z"
const ask = (id = MINE, query = "country=US&action=post-tweet") => app.inject({ method: "GET", url: `/v1/social/connections/${id}/recommended-time?${query}` })
const save = (over: Row = {}) =>
  app.inject({ method: "POST", url: "/v1/social/scheduled-posts", payload: { connectionId: MINE, action: "post-tweet", caption: "Hi", scheduledAt: NY_11, timeChoice: "recommended_48h", audienceCountry: "US", ...over } })
const change = (payload: Row) => app.inject({ method: "PATCH", url: `/v1/social/scheduled-posts/${POST}`, payload })

describe("asking for a recommended time", () => {
  it("answers the audience's hour, in any country", async () => {
    expect((await ask()).json()).toEqual({ recommendation: { scheduledAt: NY_11, timeZone: "America/New_York", withinHorizon: true, tableVersion: SLOT_TABLE_VERSION, days: [NY_11, "2026-12-30T16:00:00.000Z", "2026-12-31T16:00:00.000Z", "2027-01-01T16:00:00.000Z", "2027-01-04T16:00:00.000Z"] } })
    expect((await ask(MINE, "country=FR&action=post-tweet")).json().recommendation).toMatchObject({ scheduledAt: "2026-12-30T10:00:00.000Z", timeZone: "Europe/Paris" })
    const { countries } = (await app.inject({ method: "GET", url: "/v1/social/audience-countries" })).json()
    expect(countries.length).toBeGreaterThan(200)
    expect(countries).toContainEqual({ code: "IL", timeZone: "Asia/Jerusalem" })
  })

  it("keeps away from every post that goes out, however its time was chosen, and not from drafts, comments or the post itself", async () => {
    const time = async (query?: string) => (await ask(MINE, query)).json().recommendation.scheduledAt
    posts = [saved({ scheduled_at: NY_11, time_choice: "manual" })]
    // The next hours of the same day are the second slot's, and too close as well.
    expect(await time()).toBe("2026-12-30T16:00:00.000Z")
    expect(await time(`country=US&action=post-tweet&postId=${POST}`)).toBe(NY_11)
    posts = [saved({ scheduled_at: NY_11, status: "draft" }), saved({ scheduled_at: NY_11, action: "first-comment" }), saved({ scheduled_at: NY_11, connection_id: "other" })]
    expect(await time()).toBe(NY_11)
  })

  it.each([[THEIRS, undefined, 404], [MINE, "country=ZZ&action=post-tweet", 400], [MINE, "country=toString&action=post-tweet", 400], ["nope", undefined, 400]])("refuses %s %s", async (id, query, status) => {
    expect((await ask(id, query)).statusCode).toBe(status)
  })

  it("says it failed when the calendar cannot be read, and recommends nothing", async () => {
    failPosts = true
    expect((await ask()).statusCode).toBe(500)
  })
})

describe("saving a post with how its time was chosen", () => {
  it("keeps the audience, the slot and the table's version, and the account remembers the country", async () => {
    expect((await save()).statusCode).toBe(201)
    expect(posts[0]).toMatchObject({ audience_country: "US", audience_timezone: "America/New_York", recommended_slot: "x 23 09:00-12:00", slot_table_version: SLOT_TABLE_VERSION, time_choice: "recommended_48h" })
    expect(accounts[0]).toMatchObject({ audience_country: "US", audience_timezone: "America/New_York" })
    expect(accounts[1]).not.toHaveProperty("audience_country")
  })

  it("takes another day's recommended time, in a state by its own clock, and checks it the same way", async () => {
    const texas = (await ask(MINE, "country=US-TX&action=post-tweet")).json().recommendation
    expect(texas).toMatchObject({ scheduledAt: "2026-12-29T17:00:00.000Z", timeZone: "America/Chicago" })
    const over = { scheduledAt: texas.days[2], timeChoice: "recommended_week", audienceCountry: "US-TX" }
    expect((await save(over)).statusCode).toBe(201)
    expect(posts[0]).toMatchObject({ audience_country: "US-TX", audience_timezone: "America/Chicago", time_choice: "recommended_week", recommended_slot: "x 4 09:00-12:00" })
    expect(accounts[0]).toMatchObject({ audience_country: "US-TX" })
    expect((await save(over)).json().error.code).toBe("time_taken")
  })

  it.each([
    ["taken by another post", () => { posts = [saved({ scheduled_at: "2026-12-29T14:00:00.000Z" })] }, {}],
    ["outside the hours", () => {}, { scheduledAt: "2026-12-29T23:00:00.000Z" }],
  ])("refuses a recommended time %s", async (_name, prepare, over) => {
    prepare()
    const before = posts.length
    const res = await save(over)
    expect([res.statusCode, res.json().error.code]).toEqual([409, "time_taken"])
    expect(posts).toHaveLength(before)
  })

  it("needs a country for a recommended time", async () => {
    expect((await save({ audienceCountry: undefined })).statusCode).toBe(400)
  })

  it("never refuses the person's own time for being close to another post, and keeps the account's audience with it", async () => {
    posts = [saved({ scheduled_at: NY_11 })]
    accounts[0]!.audience_country = "FR"
    expect((await save({ timeChoice: "manual", audienceCountry: undefined })).statusCode).toBe(201)
    expect(posts[1]).toMatchObject({ audience_country: "FR", audience_timezone: "Europe/Paris", recommended_slot: null, slot_table_version: null, time_choice: "manual" })
  })

  it("says a recommended time already behind is taken, and takes one of two at the same hour in a batch as taken", async () => {
    const late = await save({ scheduledAt: "2026-12-29T11:59:00.000Z" })
    expect([late.statusCode, late.json().error.code]).toEqual([409, "time_taken"])
    const post = { connectionId: MINE, action: "post-tweet", caption: "Hi", scheduledAt: NY_11, timeChoice: "recommended_48h", audienceCountry: "US" }
    const batch = await app.inject({ method: "POST", url: "/v1/social/scheduled-posts/batch", payload: { posts: [post, post] } })
    expect([batch.statusCode, batch.json().error.code]).toEqual([409, "time_taken"])
    expect(posts).toHaveLength(0)
  })

  describe("a recommended draft that is scheduled", () => {
    const known = { audience_country: "US", time_choice: "recommended_48h", recommended_slot: "x 23 09:00-12:00", slot_table_version: "1" }
    const draft = () => saved({ scheduled_at: NY_11, status: "draft", ...known })
    const other = () => saved({ id: "other", scheduled_at: NY_11 })
    it("is checked against the posts saved since", async () => {
      posts = [draft(), other()]
      const res = await change({ status: "queued" })
      expect([res.statusCode, res.json().error.code]).toEqual([409, "time_taken"])
      expect(posts[0]).toMatchObject({ status: "draft" })
      posts = [draft()]
      expect((await change({ status: "queued" })).statusCode).toBe(200)
      expect(posts[0]).toMatchObject({ status: "queued", time_choice: "recommended_48h", audience_country: "US" })
    })
    it("goes at that time all the same when the person chose it, and is then their own", async () => {
      posts = [draft(), other()]
      expect((await change({ status: "queued", scheduledAt: NY_11, timeChoice: "manual" })).statusCode).toBe(200)
      expect(posts[0]).toMatchObject({ status: "queued", time_choice: "manual", recommended_slot: null, audience_country: "US" })
    })
  })

  it("a moved post keeps its own audience, not the account's newer one; another account drops the recommendation", async () => {
    const known = { audience_country: "US", time_choice: "recommended_48h", recommended_slot: "x 23 09:00-12:00", slot_table_version: "1" }
    accounts[0]!.audience_country = "FR"
    posts = [saved({ scheduled_at: NY_11, ...known })]
    expect((await change({ scheduledAt: "2026-12-30T16:00:00.000Z" })).statusCode).toBe(200)
    expect(posts[0]).toMatchObject({ audience_country: "US", audience_timezone: "America/New_York", time_choice: "manual" })
    const SECOND = "55555555-5555-4555-8555-555555555555"
    accounts.push({ id: SECOND, user_id: "u1", platform: "linkedin", audience_country: "FR" })
    posts = [saved({ scheduled_at: NY_11, ...known })]
    expect((await change({ connectionId: SECOND, action: "post-text", scheduledAt: NY_11 })).statusCode).toBe(200)
    expect(posts[0]).toMatchObject({ audience_country: "FR", time_choice: "manual", recommended_slot: null })
  })

  it("an older caller, and a database without the fields, save as before", async () => {
    expect((await save({ timeChoice: undefined, audienceCountry: undefined })).statusCode).toBe(201)
    expect(posts[0]).toMatchObject({ time_choice: "manual", audience_country: null })
    posts = []
    setSocialPostTimesReadyForTests(false)
    expect((await save()).statusCode).toBe(201)
    expect(posts[0]).not.toHaveProperty("time_choice")
    expect(accounts[0]).not.toHaveProperty("audience_country")
  })

  it("changing the text keeps what is known about the time; moving the post does not", async () => {
    const known = { audience_country: "US", time_choice: "recommended_48h", recommended_slot: "x 23 09:00-12:00", slot_table_version: "1" }
    posts = [saved({ scheduled_at: NY_11, ...known })]
    expect((await change({ caption: "New", scheduledAt: "2026-12-29T11:00:00-05:00", timeChoice: "manual" })).statusCode).toBe(200)
    expect(posts[0]).toMatchObject({ payload: { caption: "New" }, ...known })
    expect((await change({ scheduledAt: "2026-12-29T20:00:00.000Z" })).statusCode).toBe(200)
    expect(posts[0]).toMatchObject({ time_choice: "manual", recommended_slot: null, slot_table_version: null })
  })
})
