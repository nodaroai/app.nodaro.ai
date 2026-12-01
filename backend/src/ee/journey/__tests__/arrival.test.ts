import { describe, it, expect } from "vitest"
import { arrivalOf, ownPageOf } from "../arrival.js"

describe("arrivalOf", () => {
  it("reads a campaign landing: tags, Google's click id, the channel", () => {
    const a = arrivalOf(
      "https://nodaro.ai/ai-video-generator?utm_source=google&utm_medium=cpc&utm_campaign=journey-test&utm_term=ai%20video&gclid=abc123&email=x@y.z",
      "https://www.google.com/",
    )
    expect(a).toEqual({
      site: "nodaro.ai",
      landingPath: "/ai-video-generator",
      referrerHost: "google.com",
      utmSource: "google",
      utmMedium: "cpc",
      utmCampaign: "journey-test",
      utmTerm: "ai video",
      utmContent: null,
      gclid: "abc123",
      clickIdKind: "gclid",
      channel: "paid-search",
      source: "google",
    })
  })

  it("an organic search arrival keeps no query string", () => {
    const a = arrivalOf("https://nodaro.ai/pricing?ref=abc", "https://www.google.com/")
    expect(a).toMatchObject({ landingPath: "/pricing", channel: "organic-search", source: "google", gclid: null })
  })

  it("an AI assistant arrival", () => {
    expect(arrivalOf("https://tools.nodaro.ai/video", "https://chatgpt.com/")).toMatchObject({ site: "tools.nodaro.ai", channel: "ai-assistant", source: "chatgpt" })
    expect(arrivalOf("https://nodaro.ai/?utm_source=chatgpt.com", undefined)).toMatchObject({ channel: "ai-assistant", source: "chatgpt" })
  })

  it("keeps a click id kind but not the id of an ad network other than Google", () => {
    expect(arrivalOf("https://nodaro.ai/?fbclid=zzz", "https://l.facebook.com/")).toMatchObject({ clickIdKind: "fbclid", gclid: null, channel: "organic-social" })
  })

  it("a Nodaro site referring is no referrer", () => {
    expect(arrivalOf("https://app.nodaro.ai/", "https://nodaro.ai/blog/x")).toMatchObject({ referrerHost: null, channel: "direct" })
  })

  it("is nothing for a page that is not a Nodaro site", () => {
    expect(arrivalOf("https://evil.example/", null)).toBeNull()
    expect(arrivalOf("javascript:alert(1)", null)).toBeNull()
    expect(arrivalOf("not a url", null)).toBeNull()
  })

  it("bounds every value", () => {
    const long = "x".repeat(5000)
    const a = arrivalOf(`https://nodaro.ai/${long}?utm_source=${long}`, null)
    expect(a?.landingPath.length).toBeLessThanOrEqual(300)
    expect(a?.utmSource?.length).toBeLessThanOrEqual(120)
  })
})

describe("redactPath", () => {
  it("never keeps the token of an invitation, a share or an embed", () => {
    expect(arrivalOf("https://app.nodaro.ai/join/abcDEF123", null)?.landingPath).toBe("/join/…")
    expect(arrivalOf("https://app.nodaro.ai/embed/view/tok123", null)?.landingPath).toBe("/embed/…/…")
    expect(arrivalOf("https://app.nodaro.ai/present/s3cr3t", null)?.landingPath).toBe("/present/…")
  })

  it("hides a long opaque segment such as an id, and keeps ordinary pages", () => {
    expect(arrivalOf("https://app.nodaro.ai/editor/8a1f3c2e-0b4d-4e6f-9a7b-1c2d3e4f5a6b", null)?.landingPath).toBe("/editor/…")
    expect(arrivalOf("https://nodaro.ai/ai-video-generator", null)?.landingPath).toBe("/ai-video-generator")
  })
})

describe("ownPageOf", () => {
  it("accepts every Nodaro site and nothing else", () => {
    expect(ownPageOf("https://next.app.nodaro.ai/editor")?.site).toBe("next.app.nodaro.ai")
    expect(ownPageOf("https://nodaro.ai.evil.example/")).toBeNull()
  })

  it("keeps the pages of an address under nodaro.ai that is not on the list yet: a new site is recorded from its first day", () => {
    expect(ownPageOf("https://music.nodaro.ai/")?.site).toBe("music.nodaro.ai")
  })
})

describe("arrivalOf: a referrer under nodaro.ai", () => {
  it("one of our sites is no referrer", () => {
    expect(arrivalOf("https://app.nodaro.ai/", "https://nodaro.ai/pricing")).toMatchObject({ referrerHost: null, channel: "direct" })
    expect(arrivalOf("https://app.nodaro.ai/", "https://flow.nodaro.ai/")).toMatchObject({ referrerHost: null, channel: "direct" })
    expect(arrivalOf("https://next.app.nodaro.ai/", "https://next.nodaro.ai/")).toMatchObject({ referrerHost: null, channel: "direct" })
  })

  it("any other address under nodaro.ai is a referral, named", () => {
    expect(arrivalOf("https://nodaro.ai/", "https://partner.nodaro.ai/page")).toMatchObject({ referrerHost: "partner.nodaro.ai", channel: "referral", source: "partner.nodaro.ai" })
  })
})
