import { describe, it, expect } from "vitest"
import { isChannelSlug, touchKey, touchOf, touchOfLegacySlug, UNKNOWN_TOUCH_KEY } from "../touch-source.js"
import { buildSourceSummary, groupsOfKey, type SourceGroupRow } from "../source-summary.js"

describe("touchOfLegacySlug", () => {
  it("reads an old host slug the way a visit from that host is read", () => {
    expect(touchOfLegacySlug("chatgpt-com")).toEqual({ channel: "ai-assistant", source: "chatgpt" })
    expect(touchOfLegacySlug("chat-openai-com")).toEqual({ channel: "ai-assistant", source: "chatgpt" })
    expect(touchOfLegacySlug("perplexity-ai")).toEqual({ channel: "ai-assistant", source: "perplexity" })
    expect(touchOfLegacySlug("claude-ai")).toEqual({ channel: "ai-assistant", source: "claude" })
    expect(touchOfLegacySlug("google-com")).toEqual({ channel: "organic-search", source: "google" })
    expect(touchOfLegacySlug("news-ycombinator-com")).toEqual({ channel: "organic-social", source: "hackernews" })
  })

  it("reads a tag, and an unknown host is a referral from that host", () => {
    expect(touchOfLegacySlug("producthunt")).toEqual({ channel: "organic-social", source: "producthunt" })
    expect(touchOfLegacySlug("some-blog-io")).toEqual({ channel: "referral", source: "some.blog.io" })
  })

  it("a link from a Nodaro site is no arrival: direct", () => {
    expect(touchOfLegacySlug("nodaro-ai")).toEqual({ channel: "direct", source: null })
  })
})

describe("touchOf", () => {
  it("no slug is an account from before tracking", () => {
    expect(touchOf({ slug: null })).toBeNull()
    expect(touchKey(touchOf({ slug: null }))).toBe(UNKNOWN_TOUCH_KEY)
  })

  it("a journey slug takes the source of the first visit it was written from", () => {
    expect(touchOf({ slug: "ai-assistant", visit_channel: "ai-assistant", visit_source: "claude" })).toEqual({
      channel: "ai-assistant",
      source: "claude",
    })
    expect(touchOf({ slug: "paid-search", visit_channel: "organic-search", visit_source: "google" })).toEqual({
      channel: "paid-search",
      source: null,
    })
    expect(touchOf({ slug: "direct", visit_channel: "direct", visit_source: "x" })).toEqual({ channel: "direct", source: null })
  })

  it("an old slug and a journey slug of the same source share a key", () => {
    const old = touchKey(touchOf({ slug: "chatgpt-com" }))
    const fresh = touchKey(touchOf({ slug: "ai-assistant", visit_channel: "ai-assistant", visit_source: "chatgpt" }))
    expect(old).toBe("ai-assistant:chatgpt")
    expect(fresh).toBe(old)
  })

  it("knows the channel slugs", () => {
    expect(isChannelSlug("organic-search")).toBe(true)
    expect(isChannelSlug("chatgpt-com")).toBe(false)
  })
})

describe("buildSourceSummary", () => {
  const groups: SourceGroupRow[] = [
    { slug: null, signed_up: 50, paid: 2, eligible: 50, active: 10, revenue: [{ currency: "usd", amount: 20, customers: 2 }] },
    {
      slug: "ai-assistant",
      visit_channel: "ai-assistant",
      visit_source: "chatgpt",
      signed_up: 3,
      paid: 1,
      eligible: 0,
      active: 0,
      revenue: [{ currency: "usd", amount: 12, customers: 1 }],
    },
    { slug: "chatgpt-com", signed_up: 4, paid: 1, eligible: 4, active: 1, revenue: [{ currency: "usd", amount: 30, customers: 1 }, { currency: "eur", amount: 9, customers: 1 }] },
    { slug: "direct", visit_channel: "direct", visit_source: null, signed_up: 5, paid: 0, eligible: 1, active: 0, revenue: [] },
    { slug: "organic-search", visit_channel: "organic-search", visit_source: "google", signed_up: 0, paid: 0, eligible: 0, active: 0 },
  ]

  it("merges an old and a journey slug into one source, sums its revenue per currency, puts unknown last", () => {
    const summary = buildSourceSummary(groups)
    expect(summary.total).toBe(62)
    expect(summary.sources.map((s) => s.key)).toEqual(["ai-assistant:chatgpt", "direct", "unknown"])
    const chatgpt = summary.sources[0]!
    expect(chatgpt).toMatchObject({ channel: "ai-assistant", source: "chatgpt", users: 7, paid: 2, eligible: 4, active: 1 })
    expect(chatgpt.revenue).toEqual([
      { currency: "usd", amount: 42, customers: 2 },
      { currency: "eur", amount: 9, customers: 1 },
    ])
    expect(summary.sources[2]).toMatchObject({ key: "unknown", channel: null, source: null, users: 50 })
  })

  it("names the raw groups of a key, for the filter", () => {
    expect(groupsOfKey(groups, "ai-assistant:chatgpt")).toEqual([
      { slug: "ai-assistant", visit_channel: "ai-assistant", visit_source: "chatgpt" },
      { slug: "chatgpt-com", visit_channel: null, visit_source: null },
    ])
    expect(groupsOfKey(groups, "unknown")).toEqual([{ slug: null, visit_channel: null, visit_source: null }])
    expect(groupsOfKey(groups, "email")).toEqual([])
  })

  it("drops a revenue row with no currency and reads counts that arrive as strings", () => {
    const summary = buildSourceSummary([
      { slug: "direct", signed_up: "2" as unknown as number, paid: 1, eligible: 0, active: 0, revenue: [{ amount: 5 }, { currency: "usd", amount: "7.5", customers: 1 }] },
    ])
    expect(summary.sources[0]).toMatchObject({ users: 2, revenue: [{ currency: "usd", amount: 7.5, customers: 1 }] })
  })
})
