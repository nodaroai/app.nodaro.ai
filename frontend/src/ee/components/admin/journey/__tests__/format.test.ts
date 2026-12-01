import { describe, it, expect } from "vitest"
import { clarityRecordingsUrl, clarityVisitRecordingUrl, duration, israelTime, itemText, journeySummary, ratioSentence } from "../format"
import { arrivalPhrase, channelLabel } from "../channels"
import type { UserJourney } from "../types"

const journey = (over: Partial<UserJourney> = {}): UserJourney => ({
  unavailable: false,
  user: { id: "u1", email: "a@example.com", createdAt: "2026-11-26T07:22:00.000Z", firstTouch: null, lastTouch: null },
  arrival: {
    channel: "paid-search",
    source: "google",
    medium: "cpc",
    campaign: "journey-test",
    site: "nodaro.ai",
    landingPath: "/ai-video-generator",
    referrerHost: "google.com",
    clickIdKind: "gclid",
    at: "2026-11-26T07:14:00.000Z",
  },
  search: { term: "ai video", fromAd: true },
  estimatedQueries: null,
  where: { country: "IL", device: "desktop" },
  timing: {
    visits: 2,
    firstVisitAt: "2026-11-26T07:14:00.000Z",
    signedUpAt: "2026-11-26T07:22:00.000Z",
    paidAt: "2026-11-26T09:06:00.000Z",
    signupAfterMs: 8 * 60_000,
    paidAfterMs: 112 * 60_000,
  },
  paid: { amount: 12, currency: "usd", item: "Basic" },
  visits: [],
  truncated: false,
  ...over,
})

describe("journey format", () => {
  it("shows times in Israel time", () => {
    // 07:14 UTC is 09:14 in Israel in November (UTC+2).
    expect(israelTime("2026-11-26T07:14:00.000Z")).toBe("09:14")
  })

  it("says a share as a count out of 10, 100 or 1,000", () => {
    expect(ratioSentence(800, 10_000, "signed up")).toBe("8 of 100 signed up")
    expect(ratioSentence(560, 800, "took the free credits")).toBe("7 of 10 took the free credits")
    expect(ratioSentence(3, 10_000, "paid")).toBe("1 of 1,000 paid")
    expect(ratioSentence(0, 50, "paid")).toBe("0 of 1,000 paid")
  })

  it("writes durations in plain words", () => {
    expect(duration(8 * 60_000)).toBe("8 minutes")
    expect(duration(2 * 3_600_000)).toBe("2 hours")
    expect(duration(5 * 86_400_000)).toBe("5 days")
  })

  it("sums the journey up in one sentence", () => {
    expect(journeySummary(journey())).toBe(
      'Came from a Google ad (campaign "journey-test") after searching "ai video", signed up 8 minutes later, and paid $12 for Basic the same day.',
    )
    expect(journeySummary(journey({ arrival: null, search: null, paid: null, timing: { ...journey().timing, signupAfterMs: null, paidAt: null, paidAfterMs: null } }))).toBe(
      "No tracked visit before this account, and has not paid yet.",
    )
  })

  it("names channels, and an account from before tracking as unknown", () => {
    expect(channelLabel("ai-assistant")).toBe("AI assistants")
    expect(channelLabel(null)).toBe("Unknown (before tracking)")
    expect(arrivalPhrase("ai-assistant", "chatgpt")).toBe("an answer in ChatGPT")
  })

  it("words timeline steps", () => {
    expect(itemText({ kind: "event", at: "", name: "paid", props: { amount: 12, currency: "usd" } })).toBe("Paid $12")
    expect(itemText({ kind: "event", at: "", name: "pricing_opened", props: { site: "nodaro.ai" } })).toBe("Opened the pricing")
    expect(itemText({ kind: "page", at: "", site: "nodaro.ai", path: "/pricing", title: "Pricing" })).toBe("Pricing (/pricing)")
  })

  it("links to the account's Clarity recordings when the project is known", () => {
    expect(clarityRecordingsUrl("abc123", "u1")).toBe("https://clarity.microsoft.com/projects/view/abc123/impressions?date=Last%2030%20days&CustomUserId=is%3Bu1")
    expect(clarityRecordingsUrl(undefined, "u1")).toBe("https://clarity.microsoft.com/")
  })

  it("links a visit to its own recording: the account's recordings in that visit's time", () => {
    const visit = { startedAt: "2026-11-29T22:20:00.000Z", endedAt: "2026-11-29T22:41:30.000Z" }
    const start = Date.parse(visit.startedAt) - 10 * 60_000
    const end = Date.parse(visit.endedAt) + 10 * 60_000
    expect(clarityVisitRecordingUrl("abc123", "u1", visit)).toBe(
      `https://clarity.microsoft.com/projects/view/abc123/impressions?CustomUserId=is%3Bu1&date=Custom&start=${start}&end=${end}`,
    )
  })

  it("falls back to all the account's recordings when a visit's times cannot be read", () => {
    expect(clarityVisitRecordingUrl("abc123", "u1", { startedAt: "", endedAt: "" })).toBe(clarityRecordingsUrl("abc123", "u1"))
    expect(clarityVisitRecordingUrl("abc123", "u1", { startedAt: "2026-11-29T22:41:00Z", endedAt: "2026-11-29T22:20:00Z" })).toBe(clarityRecordingsUrl("abc123", "u1"))
    expect(clarityVisitRecordingUrl(undefined, "u1", { startedAt: "2026-11-29T22:20:00Z", endedAt: "2026-11-29T22:41:00Z" })).toBe("https://clarity.microsoft.com/")
  })
})
