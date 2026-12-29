import { describe, expect, it, vi } from "vitest"
import { createClient, StaticTokenAuth } from "../../index.js"

const ID = "00000000-0000-4000-8000-0000000000aa"

function setup(body: unknown) {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => body } as unknown as Response)
  const { social } = createClient({ baseUrl: "https://api.example.com", auth: new StaticTokenAuth("t"), fetch: fetchMock })
  const sent = () => {
    const [url, init] = fetchMock.mock.calls[0] as [string, { method: string; body?: string; headers: Record<string, string> }]
    return { url: url.replace("https://api.example.com", ""), method: init.method, body: init.body ? JSON.parse(init.body) : undefined, headers: init.headers }
  }
  return { social, sent }
}

describe("social resource", () => {
  it("reads the networks and the accounts", async () => {
    const networks = setup({ providers: [{ id: "x" }] })
    expect(await networks.social.networks()).toEqual([{ id: "x" }])
    expect(networks.sent()).toMatchObject({ method: "GET", url: "/v1/social/providers" })
    const accounts = setup({ connections: [{ id: ID }] })
    expect(await accounts.social.connections()).toEqual([{ id: ID }])
    expect(accounts.sent().url).toBe("/v1/social/connections")
  })

  it("lists posts with only the filters given", async () => {
    const { social, sent } = setup({ scheduledPosts: [] })
    expect(await social.posts({ undated: true, limit: 5 })).toEqual([])
    expect(sent().url).toBe("/v1/social/scheduled-posts?undated=true&limit=5")
    const dated = setup({ scheduledPosts: [] })
    await dated.social.posts({ undated: false })
    expect(dated.sent().url).toBe("/v1/social/scheduled-posts")
  })

  it("saves one post as given, with no idempotency key the route would not read", async () => {
    const { social, sent } = setup({ scheduledPost: { id: ID } })
    const input = { connectionId: ID, action: "post-text" as const, caption: "hi", status: "draft" as const }
    expect(await social.savePost(input)).toEqual({ id: ID })
    expect(sent()).toMatchObject({ method: "POST", url: "/v1/social/scheduled-posts", body: input })
    expect(Object.keys(sent().headers).map((h) => h.toLowerCase())).not.toContain("idempotency-key")
  })

  it("asks for a recommended time, and for the countries it can be for", async () => {
    const time = { scheduledAt: "2027-01-01T01:00:00.000Z", timeZone: "America/New_York", withinHorizon: true, tableVersion: "1" }
    const one = setup({ recommendation: time })
    expect(await one.social.recommendedTime(ID, { country: "US", action: "post-reel" })).toEqual(time)
    expect(one.sent()).toMatchObject({ method: "GET", url: `/v1/social/connections/${ID}/recommended-time?country=US&action=post-reel` })
    const countries = setup({ countries: [{ code: "US", timeZone: "America/New_York" }] })
    expect(await countries.social.audienceCountries()).toHaveLength(1)
    expect(countries.sent().url).toBe("/v1/social/audience-countries")
  })

  it("saves several together", async () => {
    const { social, sent } = setup({ groupId: "g", scheduledPosts: [] })
    expect(await social.savePosts([{ connectionId: ID, action: "post-text" }])).toEqual({ groupId: "g", scheduledPosts: [] })
    expect(sent()).toMatchObject({ method: "POST", url: "/v1/social/scheduled-posts/batch", body: { posts: [{ connectionId: ID, action: "post-text" }] } })
  })

  it("moves, cancels and keeps usual hours by id", async () => {
    const moved = setup({ scheduledPost: { id: ID } })
    await moved.social.updatePost(ID, { scheduledAt: null })
    expect(moved.sent()).toMatchObject({ method: "PATCH", url: `/v1/social/scheduled-posts/${ID}`, body: { scheduledAt: null } })
    const canceled = setup({ success: true })
    await canceled.social.cancelPost("a/b")
    expect(canceled.sent()).toMatchObject({ method: "DELETE", url: "/v1/social/scheduled-posts/a%2Fb" })
    const hours = setup({ data: {} })
    await hours.social.setPostingHours(ID, [{ days: [0], time: "18:00" }])
    expect(hours.sent()).toMatchObject({ method: "PUT", url: `/v1/social/connections/${ID}/posting-hours`, body: { postingHours: [{ days: [0], time: "18:00" }] } })
  })

  it("reads and answers invitations to a shared post", async () => {
    const list = setup({ invites: [{ id: "17", from: "dana" }] })
    expect(await list.social.collabInvites(ID)).toEqual([{ id: "17", from: "dana" }])
    const answer = setup({ data: {} })
    await answer.social.answerCollabInvite(ID, "17", true)
    expect(answer.sent()).toMatchObject({ method: "POST", url: `/v1/social/connections/${ID}/collab-invites/17`, body: { accept: true } })
    const auto = setup({ data: {} })
    await auto.social.setCollabAutoAccept(ID, ["dana"])
    expect(auto.sent()).toMatchObject({ method: "PUT", url: `/v1/social/connections/${ID}/collab-auto-accept`, body: { usernames: ["dana"] } })
  })
})
