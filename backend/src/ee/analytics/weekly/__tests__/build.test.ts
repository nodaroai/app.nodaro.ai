import { describe, expect, it } from "vitest"
import type { ClarityRow } from "../../clarity.js"
import { buildWeek, clarityWeek, linksCheck, weekChecks } from "../build.js"
import { weekNumbers } from "../numbers.js"
import { customer, daysMap, facts, on, TODAY, visits, visitsMap, week, weekEarlier } from "./fixtures.js"

const clarity = (over: Partial<ClarityRow>): ClarityRow => ({
  day: "2026-11-16", dimension: "device", key: "pc", sessions: 10, bot_sessions: 0, users: 5, dead_click_sessions: 0, rage_click_sessions: 0, quick_back_sessions: 0, error_sessions: 0, scroll_depth: null, active_seconds: 0, ...over,
})
const wholeWeek = ["16", "17", "18", "19", "20", "21", "22"].map((d) => clarity({ day: `2026-11-${d}` }))

const streak = (userId: string) => ({ userId, failures: 4, from: "2026-11-18T10:00:00Z", to: "2026-11-18T10:05:00Z", ranAgain: false, cameBack: false })
const people = ["a", "b", "c"]
const f = facts({ customers: people.map((id) => customer(id)), days: daysMap(...people.map((id) => on(id, "2026-11-18", { runs: 4, failed: 4, creditsUsed: 300, visits: 1 }))) })
const input = { facts: f, now: week({ streaks: people.map(streak), visits: visitsMap(visits("a", { seconds: 500, editorSeconds: 400 })) }), before: weekEarlier(), aha: "second-day" as const, freeCredits: new Map([["a", 300]]), creditsAt: new Map<string, string>(), late: false }

describe("a week", () => {
  it("is its numbers, its findings and everyone in them, in order", () => {
    const { data, people: rows, examples } = buildWeek(input)
    expect(examples).toEqual(people)
    expect(data).toMatchObject({ week: "2026-11-16", asOf: TODAY, numbers: { now: { signedUp: 3 }, before: { signedUp: 0 } }, aha: { step: "second-day", words: { en: "Ran something on a second day" } } })
    expect(data.findings.map((x) => x.key)).toEqual(["failed-in-a-row"])
    expect(rows).toEqual(people.map((id, position) => ({
      // Only of somebody whose visits are seen is it known that they did not come back.
      finding: "failed-in-a-row", user_id: id, position, pattern: id === "a" ? "not-back" : null,
      detail: { seconds: id === "a" ? 500 : 0, editorSeconds: id === "a" ? 400 : 0, failures: 4, steps: id === "a" ? 2 : 1, source: "organic-search:google" },
    })))
  })

  it("compares who was active by what both weeks have", () => {
    const active = (visitsSince: string | null) => {
      const visited = facts({ visitsSince, customers: people.map((id) => customer(id)), days: daysMap(on("a", "2026-11-18", { runs: 1 }), on("b", "2026-11-18", { visits: 1 })) })
      const { now } = buildWeek({ ...input, facts: visited }).data.numbers
      return now.active
    }
    expect([active("2026-11-09"), active("2026-11-16"), active(null)]).toEqual([2, 1, 1])
  })

  it("has nobody in what is told of it", () => {
    const named = facts({ customers: ["person-1", "person-2", "person-3"].map((id) => customer(id)) })
    const { data } = buildWeek({ ...input, facts: named, now: week({ streaks: ["person-1", "person-2", "person-3"].map(streak) }) })
    expect(data.findings).toHaveLength(1)
    expect(JSON.stringify(data)).not.toContain("person-")
  })

  it("has the Funnel page's own steps where they are there", () => {
    expect(buildWeek(input).data.funnel).toBeNull()
    const withFunnel = buildWeek({ ...input, now: week({ ...input.now, funnel: { visitors: 100, signed_up: 3, first_generation: 1, paid: 0 } }) }).data.funnel!
    expect(withFunnel.steps.map((s) => [s.key, s.count])).toContainEqual(["signed_up", 3])
    expect(withFunnel.biggestDrop).toMatchObject({ from: "visitors", to: "signed_up", lost: 97 })
  })
})

describe("what the recording tool counted", () => {
  it("is nothing without it", () => {
    expect(clarityWeek([])).toBeNull()
  })

  it("is the visits, the pages with angry clicks and where the clicks that did nothing came from", () => {
    const rows = [
      ...wholeWeek,
      clarity({ dimension: "page", key: "app.nodaro.ai/pricing", rage_click_sessions: 5 }),
      clarity({ dimension: "page", key: "app.nodaro.ai/pricing", day: "2026-11-17", rage_click_sessions: 4 }),
      clarity({ dimension: "page", key: "app.nodaro.ai/projects/:id", rage_click_sessions: 20 }),
      clarity({ dimension: "page", key: "(none)", rage_click_sessions: 99 }),
      clarity({ dimension: "page", key: "quiet", rage_click_sessions: 0 }),
      clarity({ dimension: "channel", key: "direct", dead_click_sessions: 7 }),
    ]
    expect(clarityWeek(rows)).toEqual({
      days: 7, sessions: 70,
      rage: [{ page: "app.nodaro.ai/projects/:id", sessions: 20 }, { page: "app.nodaro.ai/pricing", sessions: 9 }],
      dead: [{ from: "direct", sessions: 7 }],
    })
  })
})

describe("the checks of a week", () => {
  const numbers = { ...weekNumbers(f, input.now.range, null), signedUp: 100 }
  const check = (name: string, checks: ReturnType<typeof weekChecks>) => checks.find((c) => c.name === name)!

  it("hold our sign-ups to the Funnel page's", () => {
    expect(check("funnel", weekChecks(numbers, week({ funnel: { signed_up: 90 } }), null))).toEqual({ name: "funnel", ok: true, ours: 100, theirs: 90 })
    expect(check("funnel", weekChecks(numbers, week({ funnel: { signed_up: 80 } }), null)).ok).toBe(false)
    expect(check("funnel", weekChecks(numbers, week(), null)).ok).toBeNull()
    // A person or two is no share of anything.
    expect(check("funnel", weekChecks({ ...numbers, signedUp: 4 }, week({ funnel: { signed_up: 2 } }), null)).ok).toBe(true)
    // Visits were not kept all through the week: nothing to hold it to.
    expect(check("funnel", weekChecks(numbers, week({ funnel: { signed_up: 2 } }), null, false)).ok).toBeNull()
  })

  it("hold our visits to the recording tool's, when it has the whole week: it may see fewer of them, and none that we do not have", () => {
    const counted = clarityWeek(wholeWeek)
    expect(check("recordings", weekChecks(numbers, week({ sessions: 75 }), counted))).toEqual({ name: "recordings", ok: true, ours: 75, theirs: 70 })
    // Who does not allow recording, or blocks it, is not in it.
    expect(check("recordings", weekChecks(numbers, week({ sessions: 200 }), counted)).ok).toBe(true)
    expect(check("recordings", weekChecks(numbers, week({ sessions: 62 }), counted)).ok).toBe(true)
    expect(check("recordings", weekChecks(numbers, week({ sessions: 60 }), counted)).ok).toBe(false)
    expect(check("recordings", weekChecks(numbers, week({ sessions: 0 }), counted)).ok).toBe(false)
    expect(check("recordings", weekChecks(numbers, week({ sessions: 75 }), clarityWeek(wholeWeek.slice(1)))).ok).toBeNull()
    expect(check("recordings", weekChecks(numbers, week({ sessions: 75 }), counted, false)).ok).toBeNull()
  })

  it("know that every example is an account that is there", () => {
    expect(linksCheck(5, 5)).toEqual({ name: "links", ok: true, ours: 5, theirs: 5 })
    expect(linksCheck(5, 4).ok).toBe(false)
    expect(linksCheck(0, 0).ok).toBeNull()
  })
})
