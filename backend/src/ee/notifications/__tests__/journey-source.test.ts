import { describe, it, expect } from "vitest"
import { channelName, formatSourceLine } from "../journey-source.js"

const visit = {
  channel: "paid-search",
  source: "google",
  utm_campaign: "journey-test",
  utm_term: "ai video",
  site: "nodaro.ai",
  landing_path: "/ai-video-generator",
}

describe("formatSourceLine", () => {
  it("names the channel, source, campaign, search and landing page", () => {
    expect(formatSourceLine(visit, "paid-search")).toBe(
      'Source: Paid search · google · campaign "journey-test" · searched "ai video" · landed on nodaro.ai/ai-video-generator',
    )
  })

  it("adds the last touch when it differs", () => {
    expect(formatSourceLine({ ...visit, utm_campaign: null, utm_term: null }, "ai-assistant")).toBe(
      "Source: Paid search · google · landed on nodaro.ai/ai-video-generator · last touch: AI assistant",
    )
  })

  it("keeps a visitor's own tags from turning into Slack markup", () => {
    const line = formatSourceLine({ ...visit, utm_campaign: "<!channel> *x*" }, null)
    expect(line).not.toContain("<")
    expect(line).not.toContain("*")
  })
})

describe("channelName", () => {
  it("reads a slug in plain words", () => {
    expect(channelName("ai-assistant")).toBe("AI assistant")
    expect(channelName(null)).toBe("Unknown")
    expect(channelName("something-new")).toBe("Other")
    expect(channelName("<!channel> <https://evil.example|x>")).toBe("Other")
    expect(channelName("constructor")).toBe("Other")
  })
})
