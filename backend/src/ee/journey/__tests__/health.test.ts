import { describe, it, expect } from "vitest"
import { balanceAt, failedStreak, healthAt, healthOf, type HealthFacts, type HealthHistory, type HealthJob, type HealthMoment } from "../health.js"

const NOW = Date.parse("2026-11-28T12:00:00.000Z")
const DAY = 86_400_000
const ago = (days: number, hours = 0): string => new Date(NOW - days * DAY - hours * 3_600_000).toISOString()

const facts = (over: Partial<HealthFacts> = {}): HealthFacts => ({
  asOf: NOW,
  visitStarts: [],
  lastActiveAt: null,
  weekResults: { total: 0, succeeded: 0 },
  recentJobs: [],
  everSucceeded: false,
  everRan: false,
  creditsLeft: null,
  plan: null,
  ...over,
})

const ok = (d: number, h = 0): HealthJob => ({ created_at: ago(d, h), status: "completed" })
const bad = (d: number, h = 0): HealthJob => ({ created_at: ago(d, h), status: "failed" })

describe("healthOf: one row per rule", () => {
  it.each<[string, Partial<HealthFacts>, number, string, string | null]>([
    ["nothing recorded", {}, 20, "none", "No visit or job recorded yet."],
    [
      "active today, results this week",
      { visitStarts: [ago(0, 1)], lastActiveAt: ago(0, 1), weekResults: { total: 1, succeeded: 1 }, recentJobs: [ok(0, 2)], everRan: true, everSucceeded: true },
      90,
      "none",
      "Active today.",
    ],
    ["visits up week on week", { visitStarts: [ago(1), ago(2), ago(9)], lastActiveAt: ago(1) }, 80, "none", "2 visits in the last 7 days, 1 the week before."],
    ["visits down", { visitStarts: [ago(5), ago(8), ago(9), ago(10)], lastActiveAt: ago(5) }, 45, "check-in", "1 visit in the last 7 days, 3 the week before."],
    ["away more than two weeks", { visitStarts: [ago(20)], lastActiveAt: ago(20) }, 25, "win-back", "Last active 20 days ago."],
    ["away for months: still known, not 'nothing recorded'", { lastActiveAt: ago(90) }, 25, "win-back", "Last active 90 days ago."],
    [
      "three failures in a row",
      { visitStarts: [ago(0)], lastActiveAt: ago(0), weekResults: { total: 4, succeeded: 1 }, recentJobs: [bad(0, 1), bad(0, 2), bad(0, 3), ok(1)], everRan: true, everSucceeded: true },
      70,
      "review-failures",
      "The last 3 jobs failed in a row (last 3 days).",
    ],
    [
      "never succeeded",
      { visitStarts: [ago(0)], lastActiveAt: ago(0), weekResults: { total: 1, succeeded: 0 }, everRan: true },
      65,
      "help-first-result",
      "Ran jobs, but none has succeeded yet.",
    ],
    ["out of credits", { visitStarts: [ago(0)], lastActiveAt: ago(0), creditsLeft: 0 }, 70, "offer-credits", "No credits left."],
    [
      "plan barely used before renewal",
      { visitStarts: [ago(0)], lastActiveAt: ago(0), plan: { periodStart: ago(25), periodEnd: new Date(NOW + 5 * DAY).toISOString(), allotment: 1000, used: 100 } },
      70,
      "nudge-usage",
      "Used 10% of the plan's credits with 5 days to renewal.",
    ],
    [
      "plan mostly used early",
      { visitStarts: [ago(0)], lastActiveAt: ago(0), plan: { periodStart: ago(10), periodEnd: new Date(NOW + 20 * DAY).toISOString(), allotment: 1000, used: 850 } },
      85,
      "offer-upgrade",
      "Used 85% of the plan's credits with 20 days to renewal.",
    ],
    ["a heavy week reads from its counts", { lastActiveAt: ago(0), weekResults: { total: 9000, succeeded: 7803 } }, 85, "none", "7,803 results succeeded in the last 7 days."],
  ])("%s", (_name, over, score, action, reason) => {
    const h = healthOf(facts(over))
    expect(h.score).toBe(score)
    expect(h.nextAction.kind).toBe(action)
    if (reason) expect(h.reasons.map((r) => r.text)).toContain(reason)
  })

  it("stays within 0 and 100", () => {
    const worst = healthOf(facts({ lastActiveAt: ago(20), everRan: true, creditsLeft: -5 }))
    expect(worst.score).toBeGreaterThanOrEqual(0)
    const best = healthOf(facts({ visitStarts: [ago(0), ago(1)], lastActiveAt: ago(0), weekResults: { total: 12, succeeded: 12 }, everRan: true, everSucceeded: true }))
    expect(best.score).toBeLessThanOrEqual(100)
  })

  it("asks for the most pressing action when several rules want one", () => {
    const h = healthOf(facts({ visitStarts: [ago(20)], lastActiveAt: ago(0, 1), recentJobs: [bad(0, 1), bad(0, 2), bad(0, 3)], everRan: true, creditsLeft: 0 }))
    expect(h.nextAction).toEqual({ kind: "review-failures", label: "Look into the failed jobs" })
  })
})

describe("failedStreak", () => {
  it("counts the newest failures of the last three days, ignoring steps of another job", () => {
    expect(failedStreak([bad(0, 1), { ...ok(0, 2), parent_job_id: "x" }, bad(0, 3), ok(0, 4), bad(0, 5)], NOW)).toBe(2)
    expect(failedStreak([bad(5)], NOW)).toBe(0)
  })
})

describe("balanceAt", () => {
  const point = (daysAgo: number, amount: number, balance: number) => ({ created_at: ago(daysAgo), amount, balance_after: balance })

  it("is now's balance when nothing moved since", () => {
    expect(balanceAt(50, point(9, -10, 0), null)).toBe(50)
  })

  it("is the balance after the newest movement before the moment", () => {
    expect(balanceAt(50, point(9, -10, 0), point(1, 50, 50))).toBe(0)
  })

  it("derives it from the oldest later movement when none came before", () => {
    // The only rows are after the moment: the first one took 30 off and left 70.
    expect(balanceAt(20, null, point(3, -30, 70))).toBe(100)
  })

  it("is unknown without credits or without the numbers to derive it", () => {
    expect(balanceAt(null, null, point(3, -30, 70))).toBeNull()
    expect(balanceAt(20, null, { created_at: ago(3), amount: null, balance_after: 70 })).toBeNull()
  })
})

describe("healthAt", () => {
  const history: HealthHistory = {
    visitStarts: [ago(1), ago(9), ago(10)],
    firstSuccessAt: ago(9),
    creditsNow: 50,
    planCreditsNow: null,
    plan: null,
  }
  const moment = (asOf: number, over: Partial<HealthMoment> = {}): HealthMoment => ({
    asOf,
    lastJobAt: null,
    lastVisitAt: null,
    weekResults: { total: 0, succeeded: 0 },
    recentJobs: [],
    ledgerBefore: null,
    ledgerAfter: null,
    ...over,
  })

  it("scores a week ago from the facts known then", () => {
    const now = healthAt(history, moment(NOW, { lastJobAt: ago(1), lastVisitAt: ago(1), weekResults: { total: 1, succeeded: 1 } }))
    const weekAgo = healthAt(
      history,
      moment(NOW - 7 * DAY, {
        lastJobAt: ago(9),
        lastVisitAt: ago(9),
        weekResults: { total: 1, succeeded: 1 },
        ledgerBefore: { created_at: ago(9), amount: -10, balance_after: 0 },
        ledgerAfter: { created_at: ago(1), amount: 50, balance_after: 50 },
      }),
    )
    expect(now.reasons.map((r) => r.rule)).not.toContain("credits")
    expect(weekAgo.reasons.map((r) => r.rule)).toContain("credits")
    expect(weekAgo.score).not.toBe(now.score)
  })

  it("reads the balance a week ago from a later row when the ledger starts after it", () => {
    const weekAgo = healthAt(history, moment(NOW - 7 * DAY, { lastJobAt: ago(9), ledgerAfter: { created_at: ago(2), amount: 50, balance_after: 50 } }))
    expect(weekAgo.reasons.map((r) => r.rule)).toContain("credits")
  })

  it("reads the plan's use from its pool now, less this week's spend a week ago", () => {
    const planned: HealthHistory = {
      ...history,
      creditsNow: 100,
      planCreditsNow: 100,
      plan: { periodStart: ago(20), periodEnd: new Date(NOW + 10 * DAY).toISOString(), allotment: 1000 },
    }
    const now = healthAt(planned, moment(NOW, { lastJobAt: ago(0) }))
    expect(now.reasons.find((r) => r.rule === "plan-usage")?.text).toBe("Used 90% of the plan's credits with 10 days to renewal.")
    // A week ago the balance was 400: 300 of the 900 used were spent since, so 60% then.
    const weekAgo = healthAt(
      planned,
      moment(NOW - 7 * DAY, { lastJobAt: ago(7), ledgerBefore: { created_at: ago(8), amount: -5, balance_after: 400 }, ledgerAfter: { created_at: ago(6), amount: -300, balance_after: 100 } }),
    )
    expect(weekAgo.reasons.some((r) => r.rule === "plan-usage")).toBe(false)
  })
})
