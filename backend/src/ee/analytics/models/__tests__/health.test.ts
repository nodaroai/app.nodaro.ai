import { describe, expect, it } from "vitest"
import { failedStreak, healthOf, mainReason, type HealthInput, type PlanFacts } from "../health.js"
import { ACTION_ORDER, ACTIONS, isExperimental } from "../next-action.js"
import { automatic, bad, before, day, good } from "./fixtures.js"

const ASOF = "2026-11-28"
const PLAN: PlanFacts = { paid: true, renewsOn: "2026-12-20", creditsRenewOn: "2026-12-20", endsOn: null, paymentFailed: false, usedShare: 0.5 }

const input = (over: Partial<HealthInput> = {}): HealthInput => ({
  asOf: ASOF, signedUpOn: "2026-08-01", days: [], creditsLeft: 1_000, plan: null, reachedAha: null, ...over,
})

const rules = (i: HealthInput): string[] => healthOf(i).reasons.map((r) => r.rule)
const points = (i: HealthInput, rule: string): number | undefined => healthOf(i).reasons.find((r) => r.rule === rule)?.points
const text = (i: HealthInput, rule: string): string | undefined => healthOf(i).reasons.find((r) => r.rule === rule)?.text.en

describe("a customer who is doing well", () => {
  const steady = input({ days: [20, 16, 12, 9, 6, 3, 1, 0].map((d) => good(ASOF, d, 3)), reachedAha: true, plan: PLAN })

  it("has a high score, a low risk and nothing to do", () => {
    const health = healthOf(steady)
    expect(health.score).toBeGreaterThanOrEqual(90)
    expect(health).toMatchObject({ risk: "low", stage: "active", lastActiveOn: ASOF, nextAction: { kind: "none" } })
    expect(mainReason(health)).toBeNull()
  })
})

describe("recency", () => {
  it.each([[0, 15], [2, 15], [3, 5], [7, 5], [8, -10], [14, -10], [15, -20], [29, -20]])("%s days since the last activity is %s points", (days, expected) => {
    expect(points(input({ days: [good(ASOF, days)] }), "recency")).toBe(expected)
  })

  it("counts a visit as activity, not only a run", () => {
    expect(healthOf(input({ days: [good(ASOF, 20), day(before(ASOF, 1), { visits: 1, visitSeconds: 600 })] })).lastActiveOn).toBe(before(ASOF, 1))
  })

  it("takes the most from somebody who never did anything, and asks to help them from the day after they signed up", () => {
    expect(points(input({ signedUpOn: before(ASOF, 2) }), "recency")).toBe(-25)
    expect(text(input({ signedUpOn: before(ASOF, 2) }), "recency")).toBe("Nothing done yet.")
    expect(healthOf(input({ signedUpOn: before(ASOF, 1) }))).toMatchObject({ stage: "new", risk: "high", nextAction: { kind: "help-first-result" } })
    expect(healthOf(input({ signedUpOn: ASOF })).nextAction.kind).toBe("none")
  })
})

describe("an account whose days are older than they are kept", () => {
  const old = input({ signedUpOn: "2023-01-01", oldDays: { runs: 40, succeeded: 30, costUsd: 2 } })

  it("did run something, long ago: they are asked back, not helped with a first result", () => {
    expect(text(old, "recency")).toBe("Nothing run for over two years.")
    expect(points(old, "recency")).toBe(-25)
    expect(healthOf(old)).toMatchObject({ stage: "left", nextAction: { kind: "win-back" } })
  })

  it("that is here again is told by what it does now", () => {
    expect(text(input({ ...old, days: [good(ASOF, 1)] }), "recency")).toBe("Last active 1 day ago.")
  })
})

describe("what runs by itself", () => {
  const scheduled = [20, 19, 18, 5, 3, 1, 0].map((d) => automatic(ASOF, d, 2))

  it("is no sign that anybody came", () => {
    const health = healthOf(input({ days: [good(ASOF, 20), ...scheduled.slice(1)] }))
    expect(health.lastActiveOn).toBe(before(ASOF, 20))
    expect(health.reasons.find((r) => r.rule === "returning")!.text.en).toBe("Came on one day only in the last 30.")
    expect(health.reasons.find((r) => r.rule === "trend")?.points ?? 0).toBeLessThanOrEqual(0)
  })

  it("is said beside when they last came, and is worth more than nothing at all", () => {
    const i = input({ days: [good(ASOF, 20), ...scheduled.slice(1)] })
    expect(text(i, "recency")).toBe("Last came 20 days ago; what runs by itself goes on.")
    expect(points(i, "recency")).toBe(-5)
    // It stopped two weeks ago: nothing goes on.
    expect(text(input({ days: [good(ASOF, 20), automatic(ASOF, 14)] }), "recency")).toBe("Last active 20 days ago.")
    // They came in the last week: that is what is said.
    expect(text(input({ days: [good(ASOF, 5), automatic(ASOF, 1)] }), "recency")).toBe("Last active 5 days ago.")
  })

  it("keeps an account from having left, and a plan that is used by it from the highest risk", () => {
    const alone = [good(ASOF, 60), automatic(ASOF, 2, 5)]
    expect(healthOf(input({ days: alone })).stage).toBe("active")
    expect(healthOf(input({ days: [good(ASOF, 60)] })).stage).toBe("left")
    expect(healthOf(input({ days: alone, plan: PLAN })).risk).not.toBe("high")
    expect(healthOf(input({ days: [good(ASOF, 60)], plan: PLAN })).risk).toBe("high")
  })

  it("is all there is for somebody who was never seen", () => {
    expect(text(input({ days: [automatic(ASOF, 3)] }), "recency")).toBe("Only what runs by itself so far.")
    expect(points(input({ days: [automatic(ASOF, 3)] }), "recency")).toBe(0)
  })
})

describe("while visits were kept for only part of the time", () => {
  // Kept since ten days ago: one run before it, a visit on each of nine days since.
  const days = [good(ASOF, 15), ...Array.from({ length: 9 }, (_, i) => day(before(ASOF, 9 - i), { visits: 1 }))]
  const since = before(ASOF, 10)

  it("the days that are known are counted, as at least so many", () => {
    expect(text(input({ days, visitsSince: since }), "returning")).toBe("Came on 10 different days of the last 30, at least.")
    expect(points(input({ days, visitsSince: since }), "returning")).toBe(25)
    expect(text(input({ days, visitsSince: before(ASOF, 40) }), "returning")).toBe("Came on 10 different days of the last 30.")
  })

  it("nobody is said to have come on one day only", () => {
    expect(rules(input({ days: [good(ASOF, 15)], visitsSince: since }))).not.toContain("returning")
    expect(points(input({ days: [good(ASOF, 15)], visitsSince: before(ASOF, 40) }), "returning")).toBe(-15)
    // An account that began after it is known all through.
    expect(points(input({ signedUpOn: before(ASOF, 9), days: [good(ASOF, 9)], visitsSince: since }), "returning")).toBe(-15)
  })

  it("two fortnights are compared by what was run, and say so", () => {
    expect(text(input({ days: [good(ASOF, 20), good(ASOF, 15), ...days.slice(1)], visitsSince: since }), "trend")).toBe("Ran something on 0 days of the last 14, 2 of the 14 before.")
    expect(text(input({ days: [good(ASOF, 20), good(ASOF, 15), good(ASOF, 1)] }), "trend")).toBe("Active on 1 day of the last 14, 2 of the 14 before.")
  })

  it("what was run last is said to be what was run, not all that was done", () => {
    expect(text(input({ days: [good(ASOF, 15)], visitsSince: since }), "recency")).toBe("Last ran something 15 days ago.")
    expect(text(input({ days: [day(before(ASOF, 8), { visits: 1 })], visitsSince: since }), "recency")).toBe("Last active 8 days ago.")
    expect(text(input({ days: [], visitsSince: since }), "recency")).toBe("Nothing run yet.")
  })
})

describe("what they do compared with before", () => {
  it("goes up, stays, drops a little or drops by more than half", () => {
    const active = (now: number[], then: number[]) => input({ days: [...then, ...now].sort((a, b) => b - a).map((d) => good(ASOF, d)) })
    expect(points(active([1, 3, 5], [15, 18]), "trend")).toBe(5)
    expect(points(active([1, 3], [15, 18]), "trend")).toBeUndefined()
    expect(points(active([1, 3], [15, 18, 20]), "trend")).toBe(-5)
    expect(points(active([1], [15, 18, 20, 22]), "trend")).toBe(-15)
  })

  it("takes nothing from somebody who comes every day because the day has hardly begun", () => {
    // At 02:30 the last day is yesterday: fourteen days of fourteen, twice.
    const daily = input({ days: Array.from({ length: 28 }, (_, i) => good(ASOF, 28 - i)) })
    expect(points(daily, "trend")).toBeUndefined()
    expect(healthOf(daily).reasons.find((r) => r.rule === "returning")!.text.en).toBe("Came on 28 different days of the last 30.")
    expect(points(input({ days: Array.from({ length: 29 }, (_, i) => good(ASOF, 28 - i)) }), "trend")).toBeUndefined()
  })

  it("does not compare a fortnight of visits with one they were not kept in", () => {
    const visits = (from: number) => Array.from({ length: from }, (_, i) => day(before(ASOF, from - i), { visits: 1 }))
    const days = [good(ASOF, 26), good(ASOF, 20), ...visits(10)]
    expect(points(input({ days, visitsSince: before(ASOF, 10) }), "trend")).toBe(-15)
    expect(points(input({ days, visitsSince: before(ASOF, 40) }), "trend")).toBe(5)
    expect(text(input({ days, visitsSince: before(ASOF, 40) }), "trend")).toBe("Active on 10 days of the last 14, 2 of the 14 before.")
    expect(points(input({ days, visitsSince: null }), "trend")).toBe(-15)
    // Whenever it was, a visit is the last thing they did.
    expect(healthOf(input({ days, visitsSince: before(ASOF, 10) })).lastActiveOn).toBe(before(ASOF, 1))
  })

  it("says nothing of an account too young to have a fortnight before", () => {
    expect(rules(input({ signedUpOn: before(ASOF, 20), days: [good(ASOF, 1)] }))).not.toContain("trend")
  })

  it("asks for a check-in when it drops by more than half", () => {
    expect(healthOf(input({ days: [22, 20, 18, 15, 1].map((d) => good(ASOF, d)) })).nextAction.kind).toBe("check-in")
  })

  it("weighs how many days of the month they came on, which is what goes with staying", () => {
    const came = (n: number) => input({ days: Array.from({ length: n }, (_, i) => good(ASOF, 2 * (n - 1 - i) + 1)) })
    expect(points(came(1), "returning")).toBe(-15)
    expect(points(came(2), "returning")).toBe(5)
    expect(points(came(4), "returning")).toBe(20)
    expect(points(came(10), "returning")).toBe(25)
  })

  it("does not hold one day against an account in its first week", () => {
    expect(points(input({ signedUpOn: before(ASOF, 3), days: [good(ASOF, 1)] }), "returning")).toBeUndefined()
  })
})

describe("what came out", () => {
  it("is many results, some, or runs with none", () => {
    expect(points(input({ days: [good(ASOF, 1, 10)] }), "results")).toBe(10)
    expect(points(input({ days: [good(ASOF, 1, 1)] }), "results")).toBe(5)
    expect(points(input({ days: [good(ASOF, 20), bad(ASOF, 1, 2)] }), "results")).toBe(-10)
    expect(rules(input({ days: [good(ASOF, 20)] }))).not.toContain("results")
  })

  it("counts failures one after another across days, until one that worked", () => {
    expect(failedStreak([good(ASOF, 2), bad(ASOF, 1, 2), bad(ASOF, 0, 2)], ASOF)).toBe(4)
    expect(failedStreak([bad(ASOF, 2, 5), day(before(ASOF, 1), { runs: 3, succeeded: 1, failed: 2, failedInARow: 1 }), bad(ASOF, 0, 2)], ASOF)).toBe(3)
    expect(failedStreak([bad(ASOF, 3, 4)], ASOF)).toBe(4)
    expect(failedStreak([bad(ASOF, 5, 9)], ASOF)).toBe(0)
  })

  it("takes for three failures in a row, and for half the week failing", () => {
    expect(points(input({ days: [bad(ASOF, 0, 3)] }), "failures")).toBe(-20)
    expect(points(input({ days: [day(before(ASOF, 1), { runs: 4, succeeded: 2, failed: 2, failedInARow: 0 })] }), "failures")).toBe(-10)
    expect(rules(input({ days: [day(before(ASOF, 1), { runs: 4, succeeded: 3, failed: 1 })] }))).not.toContain("failures")
  })

  it("asks to look into failures before anything else but money", () => {
    expect(healthOf(input({ days: [bad(ASOF, 0, 3)], creditsLeft: 0 })).nextAction.kind).toBe("review-failures")
    expect(healthOf(input({ days: [bad(ASOF, 0, 3)], plan: { ...PLAN, paymentFailed: true } })).nextAction.kind).toBe("fix-payment")
  })

  it("asks to help somebody who ran things and got nothing", () => {
    const health = healthOf(input({ days: [bad(ASOF, 12, 2)], creditsLeft: 500 }))
    expect(rules(input({ days: [bad(ASOF, 12, 2)] }))).toContain("never")
    // Something did, on days that are no longer kept.
    expect(rules(input({ days: [bad(ASOF, 12, 2)], oldDays: { runs: 9, succeeded: 4, costUsd: 1 } }))).not.toContain("never")
    expect(health.nextAction.kind).toBe("help-first-result")
  })

  it("takes for long waits, when there were a few of them", () => {
    const waited = (runs: number, minutes: number) => input({ days: [day(before(ASOF, 1), { runs, succeeded: runs, waitedRuns: runs, waitMs: runs * minutes * 60_000 })] })
    expect(points(waited(3, 4), "waiting")).toBe(-5)
    expect(points(waited(3, 12), "waiting")).toBe(-10)
    expect(rules(waited(3, 1))).not.toContain("waiting")
    expect(rules(waited(2, 12))).not.toContain("waiting")
  })
})

describe("credits and money", () => {
  it("takes when none are left, and asks to offer some", () => {
    const health = healthOf(input({ days: [good(ASOF, 1)], creditsLeft: 0 }))
    expect(health.reasons.find((r) => r.rule === "credits")!.points).toBe(-10)
    expect(health.nextAction.kind).toBe("offer-credits")
  })

  it("asks to offer some when they are about to run out, without taking points", () => {
    const i = input({ days: [day(before(ASOF, 1), { runs: 5, succeeded: 5, creditsUsed: 700, ownCreditsUsed: 700 })], creditsLeft: 200 })
    expect(points(i, "credits")).toBe(0)
    expect(healthOf(i).nextAction.kind).toBe("offer-credits")
  })

  it("does not set their own balance against what their organization pays for", () => {
    const i = input({ days: [day(before(ASOF, 1), { runs: 5, succeeded: 5, creditsUsed: 1_400, ownCreditsUsed: 0 })], creditsLeft: 300 })
    expect(rules(i)).not.toContain("credits")
  })

  it("does not say that a member of an organization has no credits: the organization pays", () => {
    const member = (over: object) => input({ days: [day(before(ASOF, 12), { runs: 5, succeeded: 5, ...over })], creditsLeft: 0 })
    expect(rules(member({ creditsUsed: 1_400, ownCreditsUsed: 0 }))).not.toContain("credits")
    expect(rules(member({ creditsUsed: 1_400, ownCreditsUsed: 1_400 }))).toContain("credits")
  })

  it("says nothing of credits where there are none", () => {
    expect(rules(input({ days: [good(ASOF, 1)], creditsLeft: null }))).not.toContain("credits")
  })

  it("takes a lot for a payment that failed and more for a plan set to end, and says the risk is there whatever the score", () => {
    const busy = [10, 8, 6, 4, 2, 0].map((d) => good(ASOF, d, 5))
    const failed = healthOf(input({ days: busy, plan: { ...PLAN, paymentFailed: true }, reachedAha: true }))
    expect(failed.reasons.find((r) => r.rule === "payment")!.points).toBe(-25)
    expect(failed.risk).not.toBe("low")
    const leaving = healthOf(input({ days: busy, plan: { ...PLAN, endsOn: "2026-12-05" }, reachedAha: true }))
    expect(leaving).toMatchObject({ risk: "high", nextAction: { kind: "save-cancel" } })
    expect(mainReason(leaving)!.text.en).toContain("set to end in 7 days")
  })

  it("nudges a plan hardly used near its renewal, and suggests a bigger one when it is nearly used up", () => {
    expect(points(input({ days: [good(ASOF, 1)], plan: { ...PLAN, usedShare: 0.1, creditsRenewOn: "2026-12-02" } }), "plan-use")).toBe(-10)
    expect(points(input({ days: [good(ASOF, 1)], plan: { ...PLAN, usedShare: 0.9 } }), "plan-use")).toBe(5)
    expect(healthOf(input({ days: [good(ASOF, 1)], plan: { ...PLAN, usedShare: 0.9 } })).nextAction.kind).toBe("offer-upgrade")
    expect(rules(input({ days: [good(ASOF, 1)], plan: { ...PLAN, paid: false, usedShare: 0.1, creditsRenewOn: "2026-12-02" } }))).not.toContain("plan-use")
  })

  it("counts a yearly plan's credits to the month they come in, not to the year's end", () => {
    const yearly = { ...PLAN, renewsOn: "2027-06-16", creditsRenewOn: "2026-12-02", usedShare: 0.87 }
    expect(rules(input({ days: [good(ASOF, 1)], plan: yearly }))).not.toContain("plan-use")
  })
})

describe("the moment people who pay reach", () => {
  it("adds when reached, takes when not, and only points the way in the first week", () => {
    expect(points(input({ days: [good(ASOF, 1)], reachedAha: true }), "aha")).toBe(10)
    expect(points(input({ days: [good(ASOF, 1)], reachedAha: false }), "aha")).toBe(-5)
    const young = input({ signedUpOn: before(ASOF, 3), days: [good(ASOF, 1)], reachedAha: false })
    expect(points(young, "aha")).toBe(0)
    expect(healthOf(young).nextAction.kind).toBe("show-aha")
    expect(rules(input({ days: [good(ASOF, 1)] }))).not.toContain("aha")
  })
})

describe("the stage", () => {
  it("is new for a week, then active, then left after 30 quiet days", () => {
    expect(healthOf(input({ signedUpOn: before(ASOF, 6), days: [] })).stage).toBe("new")
    expect(healthOf(input({ days: [good(ASOF, 29)] })).stage).toBe("active")
    expect(healthOf(input({ days: [good(ASOF, 30)] })).stage).toBe("left")
  })

  it("is left after 30 days also for somebody who never did anything, and not before", () => {
    expect(healthOf(input({ signedUpOn: before(ASOF, 8), days: [] }))).toMatchObject({ stage: "active", risk: "high", nextAction: { kind: "help-first-result" } })
    expect(healthOf(input({ signedUpOn: before(ASOF, 29), days: [] })).stage).toBe("active")
    expect(healthOf(input({ signedUpOn: before(ASOF, 30), days: [] }))).toMatchObject({ stage: "left", risk: null, leftNow: true })
    expect(healthOf(input({ signedUpOn: before(ASOF, 31), days: [] })).leftNow).toBe(false)
    expect(healthOf(input({ days: [good(ASOF, 30)] })).leftNow).toBe(true)
    expect(healthOf(input({ days: [good(ASOF, 60), automatic(ASOF, 30)] })).leftNow).toBe(true)
  })

  it("is never left for somebody whose plan is paid: they can still leave, so the risk is high", () => {
    const quietPayer = healthOf(input({ days: [good(ASOF, 60)], plan: PLAN }))
    expect(quietPayer).toMatchObject({ stage: "active", risk: "high", nextAction: { kind: "win-back" } })
  })

  it("has no risk for somebody who already left, and one thing left to do", () => {
    expect(healthOf(input({ days: [good(ASOF, 40, 3)] }))).toMatchObject({ stage: "left", risk: null, nextAction: { kind: "win-back" } })
    expect(healthOf(input({ days: [bad(ASOF, 40)] })).nextAction.kind).toBe("help-first-result")
  })
})

describe("the score", () => {
  it("is for the day asked about: what came after is not known then", () => {
    const days = [good(ASOF, 40), good(ASOF, 1, 20)]
    const then = healthOf(input({ asOf: before(ASOF, 30), days }))
    expect(then.lastActiveOn).toBe(before(ASOF, 40))
    expect(then.reasons.map((r) => r.rule)).not.toContain("results")
  })

  it("stays between 0 and 100", () => {
    expect(healthOf(input({ days: [bad(ASOF, 28, 9)], creditsLeft: 0, reachedAha: false, plan: { ...PLAN, paymentFailed: true, endsOn: ASOF } })).score).toBe(0)
    expect(healthOf(input({ days: Array.from({ length: 14 }, (_, i) => good(ASOF, 13 - i, 20)), reachedAha: true, plan: { ...PLAN, usedShare: 0.9 } })).score).toBeLessThanOrEqual(100)
  })

  it("says why in English and in Hebrew, the biggest reason first", () => {
    const health = healthOf(input({ days: [good(ASOF, 20), bad(ASOF, 0, 4)], creditsLeft: 0, plan: { ...PLAN, usedShare: 0.9 } }))
    for (const r of health.reasons) {
      expect(r.text.en).toMatch(/^[\x20-\x7E]+$/)
      expect(r.text.he).toMatch(/[\u0590-\u05FF]/)
      expect(r.text.he).not.toMatch(/[A-Za-z]/)
    }
    const sizes = health.reasons.map((r) => Math.abs(r.points))
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a))
  })
})

describe("the next actions", () => {
  it("are each worded in both languages", () => {
    for (const kind of [...ACTION_ORDER, "none"] as const) {
      expect(ACTIONS[kind].label.en.length).toBeGreaterThan(5)
      expect(ACTIONS[kind].label.he).toMatch(/[\u0590-\u05FF]/)
    }
  })

  it("never withhold from half of the people what is owed to them", () => {
    for (const kind of ["fix-payment", "save-cancel", "review-failures", "none"] as const) expect(isExperimental(kind)).toBe(false)
    expect(isExperimental("win-back")).toBe(true)
  })
})
