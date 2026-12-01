import { describe, it, expect } from "vitest"
import { channelOf, isOwnHost, referrerHostOf } from "../channel.js"
import { isOwnSite } from "../own-sites.js"

describe("channelOf", () => {
  it("an ad click is paid search, whatever the tags", () => {
    expect(channelOf({ clickIdKind: "gclid" })).toEqual({ channel: "paid-search", source: "google" })
    expect(channelOf({ clickIdKind: "msclkid" })).toEqual({ channel: "paid-search", source: "bing" })
    expect(channelOf({ clickIdKind: "gclid", utmSource: "youtube" })).toEqual({ channel: "paid-video", source: "youtube" })
  })

  it("a cpc campaign is paid search on a search engine, paid social on a social site", () => {
    expect(channelOf({ utmSource: "google", utmMedium: "cpc", utmCampaign: "journey-test" })).toEqual({ channel: "paid-search", source: "google" })
    expect(channelOf({ utmSource: "facebook", utmMedium: "paid" })).toEqual({ channel: "paid-social", source: "facebook" })
    expect(channelOf({ utmSource: "partner-site", utmMedium: "cpc" })).toEqual({ channel: "paid-other", source: "partner-site" })
  })

  it("a search engine referrer with no tags is organic search", () => {
    expect(channelOf({ referrerHost: "google.com" })).toEqual({ channel: "organic-search", source: "google" })
    expect(channelOf({ referrerHost: "google.co.il" })).toEqual({ channel: "organic-search", source: "google" })
    expect(channelOf({ referrerHost: "duckduckgo.com" })).toEqual({ channel: "organic-search", source: "duckduckgo" })
  })

  it("an AI assistant is its own channel, by referrer or by tag", () => {
    expect(channelOf({ referrerHost: "chatgpt.com" })).toEqual({ channel: "ai-assistant", source: "chatgpt" })
    expect(channelOf({ utmSource: "chatgpt.com" })).toEqual({ channel: "ai-assistant", source: "chatgpt" })
    expect(channelOf({ referrerHost: "perplexity.ai" })).toEqual({ channel: "ai-assistant", source: "perplexity" })
    expect(channelOf({ referrerHost: "gemini.google.com" })).toEqual({ channel: "ai-assistant", source: "gemini" })
    expect(channelOf({ referrerHost: "claude.ai" })).toEqual({ channel: "ai-assistant", source: "claude" })
    expect(channelOf({ referrerHost: "copilot.microsoft.com" })).toEqual({ channel: "ai-assistant", source: "copilot" })
  })

  it("social and video sites", () => {
    expect(channelOf({ referrerHost: "t.co" })).toEqual({ channel: "organic-social", source: "x" })
    expect(channelOf({ referrerHost: "youtube.com" })).toEqual({ channel: "organic-video", source: "youtube" })
    expect(channelOf({ utmSource: "instagram", utmMedium: "social" })).toEqual({ channel: "organic-social", source: "instagram" })
    expect(channelOf({ clickIdKind: "fbclid" })).toEqual({ channel: "organic-social", source: "facebook" })
  })

  it("email, display, affiliates", () => {
    expect(channelOf({ utmSource: "newsletter", utmMedium: "email" }).channel).toBe("email")
    expect(channelOf({ utmSource: "network", utmMedium: "display" }).channel).toBe("display")
    expect(channelOf({ utmSource: "partner", utmMedium: "affiliate" }).channel).toBe("affiliates")
  })

  it("no referrer and no tags is direct; a Nodaro site referring is no arrival", () => {
    expect(channelOf({})).toEqual({ channel: "direct", source: null })
    expect(channelOf({ referrerHost: "nodaro.ai" })).toEqual({ channel: "direct", source: null })
    expect(channelOf({ referrerHost: "app.nodaro.ai" })).toEqual({ channel: "direct", source: null })
    expect(channelOf({ referrerHost: "flow.nodaro.ai" })).toEqual({ channel: "direct", source: null })
    expect(channelOf({ referrerHost: "tools.nodaro.ai" })).toEqual({ channel: "direct", source: null })
    expect(channelOf({ referrerHost: "next.app.nodaro.ai" })).toEqual({ channel: "direct", source: null })
  })

  it("any other address under nodaro.ai is a referral: it may serve pages that are not one of our sites", () => {
    expect(channelOf({ referrerHost: "partner.nodaro.ai" })).toEqual({ channel: "referral", source: "partner.nodaro.ai" })
    expect(channelOf({ referrerHost: "next.partner.nodaro.ai" })).toEqual({ channel: "referral", source: "next.partner.nodaro.ai" })
  })

  it("any other site is a referral; an unknown tag is unassigned", () => {
    expect(channelOf({ referrerHost: "someblog.dev" })).toEqual({ channel: "referral", source: "someblog.dev" })
    expect(channelOf({ utmSource: "mystery" }).channel).toBe("unassigned")
    expect(channelOf({ utmSource: "mystery", utmMedium: "weird" }).channel).toBe("unassigned")
  })
})

describe("referrerHostOf and isOwnHost", () => {
  it("strip www and refuse what is no URL", () => {
    expect(referrerHostOf("https://www.google.com/search?q=x")).toBe("google.com")
    expect(referrerHostOf("not a url")).toBeNull()
    expect(referrerHostOf("")).toBeNull()
  })

  it("an Android app: Google's search app is Google, any other app is its own referrer", () => {
    expect(referrerHostOf("android-app://com.google.android.googlequicksearchbox/")).toBe("google.com")
    const gmail = referrerHostOf("android-app://com.google.android.gm/")
    expect(gmail).toBe("app:com.google.android.gm")
    expect(channelOf({ referrerHost: gmail })).toEqual({ channel: "referral", source: "app:com.google.android.gm" })
  })

  it("know the addresses under nodaro.ai", () => {
    expect(isOwnHost("localhost")).toBe(false)
    expect(isOwnHost("nodaro.ai")).toBe(true)
    expect(isOwnHost("tools.nodaro.ai")).toBe(true)
    expect(isOwnHost("notnodaro.ai")).toBe(false)
  })
})

describe("isOwnSite", () => {
  it("is one of our sites, or its staging copy", () => {
    for (const site of ["nodaro.ai", "www.nodaro.ai", "app.nodaro.ai", "flow.nodaro.ai", "tools.nodaro.ai", "recast.nodaro.ai", "person.nodaro.ai"]) {
      expect(isOwnSite(site), site).toBe(true)
      expect(isOwnSite(`next.${site}`), `next.${site}`).toBe(true)
    }
  })

  it("is no other address, under nodaro.ai or not", () => {
    for (const host of ["partner.nodaro.ai", "next.partner.nodaro.ai", "nodaro.ai.evil.example", "notnodaro.ai", "next.", "", null, undefined]) {
      expect(isOwnSite(host), String(host)).toBe(false)
    }
  })

  it("every site that sends visits today is one of ours", () => {
    // The sites production had recorded visits for on 2026-12-01.
    for (const site of ["nodaro.ai", "next.nodaro.ai", "app.nodaro.ai", "next.app.nodaro.ai", "flow.nodaro.ai", "next.flow.nodaro.ai", "tools.nodaro.ai", "next.tools.nodaro.ai", "recast.nodaro.ai", "person.nodaro.ai", "next.voice.nodaro.ai"]) {
      expect(isOwnSite(site), site).toBe(true)
    }
  })
})
