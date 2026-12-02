import { describe, expect, it } from "vitest"
import { sourceWords } from "../names.js"
import { madeSomething, sourcesOf, weekNumbers } from "../numbers.js"
import { STEPS, stepsReached } from "../steps.js"
import { weekBefore, weekRange } from "../week.js"
import { customer, daysMap, facts, on, WEEK } from "./fixtures.js"

const RANGE = weekRange(WEEK)
const BEFORE = weekRange(weekBefore(WEEK))

describe("the week in numbers", () => {
  const people = facts({
    customers: [
      customer("new-made"),
      customer("new-nothing", { source: "ai-assistant:chatgpt" }),
      customer("old", { createdAt: "2026-10-01T00:00:00Z" }),
      customer("last-week", { createdAt: "2026-11-10T00:00:00Z", source: "ai-assistant:chatgpt" }),
      customer("later", { createdAt: "2026-11-23T01:00:00Z" }),
    ],
    days: daysMap(
      on("new-made", "2026-11-17", { runs: 3, succeeded: 2, failed: 1, visits: 1 }),
      on("new-made", "2026-11-19", { runs: 1, succeeded: 1 }),
      // Its first result was long before the week.
      on("old", "2026-10-02", { runs: 1, succeeded: 1 }),
      // And it came on a second day only now.
      on("old", "2026-11-18", { runs: 5, succeeded: 5 }),
      // Made its first result last week, came back on another day this week.
      on("last-week", "2026-11-10", { runs: 1, succeeded: 1 }),
      on("last-week", "2026-11-20", { runs: 1, failed: 1 }),
      on("new-nothing", "2026-11-18", { visits: 1, visitSeconds: 30 }),
      // Monday after the week.
      on("later", "2026-11-23", { runs: 9, succeeded: 9 }),
    ),
    money: [
      { customerId: "old", at: "2026-11-20T10:00:00Z", kind: "payment", currency: "usd", grossMinor: 1_200, feeMinor: 65, netMinor: 1_135 },
      { customerId: "old", at: "2026-11-23T00:00:00Z", kind: "payment", currency: "usd", grossMinor: 9_900, feeMinor: 0, netMinor: 9_900 },
    ],
  })

  it("counts who signed up, got a first result, came on another day, and paid for the first time", () => {
    expect(weekNumbers(people, RANGE, "second-day")).toEqual({
      signedUp: 2, firstResult: 1, aha: 3, paid: 1, active: 4, runs: 10, failedRuns: 2, netUsd: 11.35,
    })
    expect(weekNumbers(people, BEFORE, "second-day")).toMatchObject({ signedUp: 1, firstResult: 1, aha: 0, paid: 0, netUsd: 0 })
  })

  it("counts the visitors, who took the free credits and who opened the pricing, of the accounts only", () => {
    const steps = {
      siteVisits: { value: 4_000, from: "2026-11-17" },
      // "nobody" is no customer here (the company's own, or gone): not counted.
      pricingOpened: { value: ["new-made", "old", "nobody"], from: null },
      creditsAt: new Map([
        ["new-made", "2026-11-17T10:01:00Z"],
        ["last-week", "2026-11-10T00:01:00Z"],
        ["later", "2026-11-23T01:01:00Z"],
        ["nobody", "2026-11-18T00:00:00Z"],
      ]),
    }
    expect(weekNumbers(people, RANGE, "second-day", true, steps)).toMatchObject({
      visited: 4_000, visitedFrom: "2026-11-17", tookCredits: 1, openedPricing: 2, openedPricingFrom: null,
    })
    expect(weekNumbers(people, BEFORE, "second-day", true, { siteVisits: null, pricingOpened: null, creditsAt: steps.creditsAt })).toMatchObject({
      visited: null, tookCredits: 1, openedPricing: null,
    })
  })

  it("says of nobody that it is their first when older days of theirs are no longer kept", () => {
    // The same week two years later, when what was before June 2026 is no longer kept.
    const later = { ...people, today: "2028-07-20", customers: [...people.customers, customer("ancient", { createdAt: "2025-03-01T00:00:00Z" })] }
    const days = new Map([...later.days, ["ancient", [on("ancient", "2026-11-18", { runs: 1, succeeded: 1 }), on("ancient", "2026-11-19", { runs: 1, succeeded: 1 })]]])
    expect(weekNumbers({ ...later, days }, RANGE, "second-day")).toMatchObject({ firstResult: 1, aha: 3 })
    expect(weekNumbers({ ...later, today: "2026-11-23", days }, RANGE, "second-day")).toMatchObject({ firstResult: 2, aha: 4 })
  })

  it("counts who was active by runs alone, when it is compared with a week without visits", () => {
    expect(weekNumbers(people, RANGE, null).active).toBe(4)
    expect(weekNumbers(people, RANGE, null, false).active).toBe(3)
  })

  it("does not count a step that is not known", () => {
    expect(weekNumbers(people, RANGE, null).aha).toBeNull()
  })

  it("tells where the new ones came from and how many of each made something, the biggest first", () => {
    expect(sourcesOf(people, RANGE, BEFORE)).toEqual([
      { source: "ai-assistant:chatgpt", signedUp: 1, made: 0, before: 1 },
      { source: "organic-search:google", signedUp: 1, made: 1, before: 0 },
    ])
  })

  it("knows who made something by the end of the week, and not after it", () => {
    expect(madeSomething(people, "new-made", RANGE)).toBe(true)
    expect(madeSomething(people, "later", RANGE)).toBe(false)
  })
})

describe("how far somebody got", () => {
  it("is how many of the eight steps of its page", () => {
    expect(STEPS).toBe(8)
    expect(stepsReached({ signedUpOn: "2026-11-01", days: [], freeCredits: 300 })).toBe(0)
    expect(stepsReached({
      signedUpOn: "2026-11-01",
      freeCredits: 300,
      days: [
        on("a", "2026-11-01", { visits: 1, succeeded: 6, videos: 1, creditsUsed: 200 }),
        on("a", "2026-11-04", { visits: 1, succeeded: 4, creditsUsed: 100, shares: 1, workflows: 1, invites: 1 }),
      ],
    })).toBe(8)
  })

  it("does not count ten results that are not in one week, or a second visit on the day of signing up", () => {
    const days = [on("a", "2026-11-01", { visits: 2, succeeded: 5 }), on("a", "2026-11-08", { succeeded: 5 })]
    expect(stepsReached({ signedUpOn: "2026-11-01", days, freeCredits: null })).toBe(1)
  })
})

describe("a source", () => {
  it("is named in both languages, as the admin pages name it", () => {
    expect(sourceWords("organic-search:google")).toEqual({ en: "Google search", he: "חיפוש בגוגל" })
    expect(sourceWords("paid-search:google")).toEqual({ en: "Google ads", he: "פרסום בגוגל" })
    expect(sourceWords("ai-assistant:chatgpt")).toEqual({ en: "ChatGPT", he: "צ׳אט ג׳י־פי־טי" })
    expect(sourceWords("direct")).toEqual({ en: "Direct", he: "כניסה ישירה" })
    expect(sourceWords("unknown")).toEqual({ en: "Unknown (before tracking)", he: "לא ידוע (לפני המעקב)" })
    // A host stays a host; a source nobody heard of is said as it is.
    expect(sourceWords("referral:example.com")).toEqual({ en: "example.com", he: "example.com" })
    expect(sourceWords("referral:newsletter")).toEqual({ en: "Newsletter", he: "Newsletter" })
  })
})
