import { describe, expect, it } from "vitest"
import {
  NEUTRAL_SOURCE_COLOR,
  sourceColor,
  sourceFullLabel,
  sourceKeyOf,
  sourceShortLabel,
  touchOfKey,
  UNKNOWN_SOURCE_COLOR,
  UNKNOWN_SOURCE_KEY,
} from "../sources"

describe("source keys", () => {
  it("builds the server's key and reads it back, a source with colons included", () => {
    expect(sourceKeyOf({ channel: "ai-assistant", source: "chatgpt" })).toBe("ai-assistant:chatgpt")
    expect(sourceKeyOf({ channel: "direct", source: null })).toBe("direct")
    expect(sourceKeyOf(null)).toBe(UNKNOWN_SOURCE_KEY)
    expect(touchOfKey("referral:app:com.x")).toEqual({ channel: "referral", source: "app:com.x" })
    expect(touchOfKey(UNKNOWN_SOURCE_KEY)).toBeNull()
  })
})

describe("one look per source", () => {
  it("gives the named sources their own colour, the rest a neutral one, unknown grey", () => {
    expect(sourceColor("ai-assistant:chatgpt")).toBe("#ef4444")
    expect(sourceColor("ai-assistant:claude")).toBe("#3b82f6")
    expect(sourceColor("ai-assistant:gemini")).toBe("#a855f7")
    expect(sourceColor("ai-assistant:perplexity")).toBe("#14b8a6")
    expect(sourceColor("organic-search:google")).toBe("#22c55e")
    expect(sourceColor("paid-search:google")).toBe("#f59e0b")
    expect(sourceColor("direct")).toBe("#7c8db5")
    expect(sourceColor("organic-social:reddit")).toBe(NEUTRAL_SOURCE_COLOR)
    expect(sourceColor(UNKNOWN_SOURCE_KEY)).toBe(UNKNOWN_SOURCE_COLOR)
  })

  it("names a source short for a chip and in full for a row", () => {
    expect(sourceShortLabel("ai-assistant:chatgpt")).toBe("ChatGPT")
    expect(sourceFullLabel("ai-assistant:chatgpt")).toBe("AI assistants · ChatGPT")
    expect(sourceShortLabel("paid-search:google")).toBe("Google Ads")
    expect(sourceShortLabel("organic-search:bing")).toBe("Bing search")
    expect(sourceShortLabel("paid-social:facebook")).toBe("Facebook ads")
    expect(sourceShortLabel("referral:some.blog.io")).toBe("some.blog.io")
    expect(sourceShortLabel("email")).toBe("Email")
    expect(sourceShortLabel(UNKNOWN_SOURCE_KEY)).toBe("Unknown (before tracking)")
  })
})
