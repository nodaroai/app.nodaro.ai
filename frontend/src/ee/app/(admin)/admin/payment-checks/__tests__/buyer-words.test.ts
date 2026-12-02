// @vitest-environment node
import { describe, expect, it } from "vitest"
import type { JourneyVisit, TimelineItem, UserJourney } from "@/ee/components/admin/journey/types"
import { arrivalLine, buyerStory, clockWords, countryIn, pageLanguageIn, stepWords } from "../buyer-words"

/** A moment of the admin's own clock, so what is said does not depend on where the test runs. */
const at = (hour: number, minute: number, second = 0, day = 2): string => new Date(2026, 11, day, hour, minute, second).toISOString()

const page = (when: string, path: string): TimelineItem => ({ kind: "page", at: when, site: "nodaro.ai", path, title: null })
const step = (when: string, name: string, props: Record<string, unknown> = {}): Extract<TimelineItem, { kind: "event" }> => ({ kind: "event", at: when, name, props })

const visit = (over: Partial<JourneyVisit>): JourneyVisit => ({
  id: "v1", startedAt: at(11, 40), channel: "organic-search", source: "google", campaign: null, site: "nodaro.ai", landingPath: "/", referrerHost: "google.com", items: [], ...over,
})

function journey(visits: readonly JourneyVisit[], over: Partial<UserJourney> = {}): UserJourney {
  const first = visits.find((v) => v.id !== null)
  return {
    unavailable: false,
    user: { id: "u-1", email: "buyer@example.com", createdAt: at(11, 41), firstTouch: null, lastTouch: null },
    arrival: first
      ? { channel: first.channel!, source: first.source, medium: null, campaign: first.campaign, site: first.site!, landingPath: first.landingPath!, referrerHost: first.referrerHost, clickIdKind: null, at: first.startedAt }
      : null,
    search: null,
    estimatedQueries: null,
    where: first ? { country: "KZ", device: "desktop" } : null,
    timing: { visits: visits.length, firstVisitAt: first?.startedAt ?? null, signedUpAt: at(11, 41), paidAt: null, signupAfterMs: null, paidAfterMs: null },
    paid: null,
    visits,
    truncated: false,
    ...over,
  }
}

/** Came from a Google search, signed up, opened the pricing and paid for Standard within three minutes; came back later to the MCP page. */
const KZ = journey([
  visit({
    items: [
      page(at(11, 40), "/"),
      page(at(11, 41), "/pricing"),
      step(at(11, 41, 5), "signup"),
      step(at(11, 41, 10), "credits_claimed"),
      step(at(11, 42), "pricing_opened"),
      step(at(11, 42, 20), "checkout_started", { variant: "Standard" }),
      // The app records the payment a few seconds after Stripe.
      step(at(11, 42, 51), "paid", { amount: 29, currency: "usd" }),
    ],
  }),
  visit({ id: "v2", startedAt: at(13, 30), channel: "direct", source: null, landingPath: "/mcp", referrerHost: null }),
])

const PAID_AT = at(11, 42, 48)

describe("where a buyer first came from", () => {
  it("is one line: the country, the way in, the device", () => {
    const arrival = { country: "KZ", device: "desktop", channel: "organic-search", source: "google" }
    expect(arrivalLine(arrival, "he")).toBe("קזחסטן · חיפוש בגוגל · מחשב")
    expect(arrivalLine(arrival, "en")).toBe("Kazakhstan · Google search · Computer")
    expect(arrivalLine({ country: "US", device: "desktop", channel: "ai-assistant", source: "chatgpt" }, "en")).toBe("United States · ChatGPT · Computer")
  })

  it("leaves out what is not known, never writing a code or a placeholder", () => {
    expect(arrivalLine({ country: null, device: null, channel: "direct", source: null }, "en")).toBe("Direct")
    expect(countryIn("XX", "en")).toBeNull()
    expect(countryIn("T1", "en")).toBeNull()
    expect(countryIn("", "he")).toBeNull()
  })

  it("says the language of the first page when its address names one", () => {
    expect(pageLanguageIn("/es", "he")).toBe("ספרדית")
    expect(pageLanguageIn("/es/pricing", "en")).toBe("Spanish")
    expect(pageLanguageIn("/pt-br/apps", "en")).toBe("Brazilian Portuguese")
    expect(pageLanguageIn("/", "en")).toBeNull()
    expect(pageLanguageIn("/mcp", "en")).toBeNull()
    expect(pageLanguageIn("/en/pricing", "en")).toBeNull()
  })
})

describe("what the buyer did before paying", () => {
  const story = buyerStory(KZ, PAID_AT, PAID_AT)

  it("is every visit and step up to the purchase, in order, in both languages", () => {
    expect(story.lines.map((l) => l.words.en)).toEqual([
      "First visit · Google search · nodaro.ai/ · 2 pages",
      "Signed up",
      "Took the free credits",
      "Opened the pricing",
      "Opened a payment page for Standard",
      "Paid $29.00",
    ])
    expect(story.lines.map((l) => l.words.he)).toEqual([
      "ביקור ראשון · חיפוש בגוגל · nodaro.ai/ · 2 דפים",
      "נרשם",
      "לקח את הקרדיטים החינמיים",
      "פתח את דף המחירים",
      "פתח דף תשלום ל־Standard",
      "שילם $29.00",
    ])
  })

  it("counts the visits and pages before it, and how long before it the first visit was", () => {
    expect(story).toMatchObject({ visitsBefore: 1, pagesBefore: 2, firstVisitBeforeMs: 2 * 60_000 + 48_000, landing: { site: "nodaro.ai", path: "/" } })
    expect(story.arrival).toEqual({ country: "KZ", device: "desktop", channel: "organic-search", source: "google" })
  })

  it("tells a visit that began after the purchase apart", () => {
    expect(story.visitsAfter.map((v) => v.landingPath)).toEqual(["/mcp"])
  })

  it("tells the first visit and the last ones of a long history, and says how many are left out", () => {
    const visits = Array.from({ length: 12 }, (_, i) => visit({ id: `v${i}`, startedAt: at(1 + i, 0, 0, 1), channel: i === 0 ? "paid-search" : "direct", source: i === 0 ? "google" : null }))
    const long = buyerStory(journey(visits), PAID_AT, PAID_AT)
    expect(long.visitsBefore).toBe(12)
    expect(long.lines.filter((l) => l.kind === "visit")).toHaveLength(8)
    expect(long.lines[1]).toMatchObject({ kind: "gap", words: { en: "…and 4 visits more", he: "…ועוד 4 ביקורים" } })
  })

  it("is the steps alone when no visit was tracked", () => {
    const untracked = buyerStory(journey([{ ...visit({ id: null, channel: null, source: null, site: null, landingPath: null }), items: [step(at(11, 41), "signup")] }]), PAID_AT, PAID_AT)
    expect(untracked.arrival).toBeNull()
    expect(untracked.visitsBefore).toBe(0)
    expect(untracked.lines.map((l) => l.words.en)).toEqual(["Signed up"])
  })
})

describe("a step's words", () => {
  it("names what it can and stays plain otherwise", () => {
    expect(stepWords(step(PAID_AT, "checkout_started")).en).toBe("Opened a payment page")
    expect(stepWords(step(PAID_AT, "onboarding_answer", { answer: "Ads for my shop" })).he).toBe('ענה על שאלת הפתיחה: "Ads for my shop"')
    expect(stepWords(step(PAID_AT, "paid", { amount: "not a number" })).en).toBe("Paid")
    expect(stepWords(step(PAID_AT, "something_new")).en).toBe("something_new")
  })
})

describe("a line's moment", () => {
  it("is the clock on the purchase's day, and the day too on any other", () => {
    expect(clockWords(at(11, 40), PAID_AT, "en")).toBe("11:40")
    expect(clockWords(at(9, 5, 0, 1), PAID_AT, "en")).toBe("1 Dec 2026, 09:05")
  })
})
