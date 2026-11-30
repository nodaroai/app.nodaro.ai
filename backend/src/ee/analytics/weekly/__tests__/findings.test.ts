import { describe, expect, it } from "vitest"
import type { PlanFacts } from "../../models/health.js"
import { findingsOf as findings, MAX_FINDINGS, type FindingKind, type FindingsInput } from "../findings.js"
import { customer, daysMap, facts, on, visits, visitsMap, week, weekEarlier } from "./fixtures.js"

const plan = (over: Partial<PlanFacts> = {}): PlanFacts => ({ paid: true, renewsOn: "2026-12-20", creditsRenewOn: "2026-12-20", endsOn: null, paymentFailed: false, usedShare: 0.2, ...over })
const findingsOf = (input: Omit<FindingsInput, "aha" | "late"> & Partial<FindingsInput>) => findings({ aha: null, late: false, ...input })

const of = (kind: FindingKind, found: ReturnType<typeof findingsOf>) => found.find((f) => f.finding.kind === kind)
const many = (count: number, prefix: string): readonly string[] => Array.from({ length: count }, (_, i) => `${prefix}${i}`)

describe("what stood out in a week", () => {
  it("is nothing when nothing did", () => {
    expect(findingsOf({ facts: facts(), now: week(), before: weekEarlier() })).toEqual([])
  })

  it("is a source whose people make something far less than everyone else's, and everyone of it who made nothing", () => {
    const stuck = many(20, "gpt")
    const fine = many(20, "goo")
    const f = facts({
      customers: [...stuck.map((id) => customer(id, { source: "ai-assistant:chatgpt" })), ...fine.map((id) => customer(id))],
      days: daysMap(
        ...fine.slice(0, 15).map((id) => on(id, "2026-11-18", { runs: 1, succeeded: 1 })),
        ...stuck.slice(0, 2).map((id) => on(id, "2026-11-18", { runs: 1, succeeded: 1 })),
        on("gpt2", "2026-11-18", { runs: 2, failed: 2 }),
        on("gpt3", "2026-11-18", { runs: 1 }),
      ),
    })
    const seen = many(10, "gpt").slice(6).map((id) => visits(id))
    const now = week({ visits: visitsMap(visits("gpt4", { openedEditor: true, seconds: 900, editorSeconds: 800 }), visits("gpt5"), ...seen) })
    const found = findingsOf({ facts: f, now, before: weekEarlier() })
    const source = of("source-stuck", found)!
    expect(source.finding).toMatchObject({
      key: "source-stuck:ai-assistant:chatgpt", people: 18, before: 0,
      numbers: { signedUp: 20, made: 2, madePercent: 10, othersMadePercent: 75 },
    })
    // Who was never seen is not said to have opened nothing: their browser may ask not to be counted.
    expect(source.finding.patterns).toEqual([
      { key: "never-opened-editor", people: 5 },
      { key: "opened-no-run", people: 1 },
      { key: "runs-failed", people: 1 },
      { key: "run-not-ended", people: 1 },
    ])
    // Who tried longest first.
    expect(source.everyone[0]).toMatchObject({ userId: "gpt4", pattern: "opened-no-run", seconds: 900, editorSeconds: 800 })
    // The same people are not told a second time as everyone who made nothing.
    expect(of("nothing-made", found)).toBeUndefined()
  })

  it("is everyone new who made nothing, when the source that stands out has too few people to be told", () => {
    // Ten from one source, of whom four made nothing; everyone else made something but five.
    const gpt = many(10, "gpt")
    const goo = many(90, "goo")
    const f = facts({
      customers: [...gpt.map((id) => customer(id, { source: "ai-assistant:chatgpt" })), ...goo.map((id) => customer(id))],
      days: daysMap(...[...gpt.slice(0, 6), ...goo.slice(0, 85)].map((id) => on(id, "2026-11-18", { runs: 1, succeeded: 1 }))),
    })
    const told = findingsOf({ facts: f, now: week(), before: weekEarlier() })
    expect(of("source-stuck", told)).toBeUndefined()
    expect(of("nothing-made", told)!.finding.people).toBe(9)
  })

  it("is everyone new who made nothing, when no one source stands out", () => {
    const people = many(10, "p")
    const f = facts({ customers: people.map((id) => customer(id)), days: daysMap(...people.slice(0, 4).map((id) => on(id, "2026-11-17", { runs: 1, succeeded: 1 }))) })
    expect(of("nothing-made", findingsOf({ facts: f, now: week(), before: weekEarlier() }))!.finding).toMatchObject({ people: 6, numbers: { signedUp: 10, percent: 60 }, before: 0 })
  })

  it("does not name one of many sources that luck alone explains: so many are asked about at once", () => {
    // One source where 4 of 12 made something against about two thirds of the rest: alone it would be named.
    const unlucky = many(12, "ch")
    const rest = (of: number) => Array.from({ length: of }, (_, s) => many(12, `s${s}-`).map((id) => ({ id, source: `referral:site-${s}` }))).flat()
    const told = (sources: number) => {
      const others = rest(sources)
      const f = facts({
        customers: [...unlucky.map((id) => customer(id, { source: "ai-assistant:chatgpt" })), ...others.map(({ id, source }) => customer(id, { source }))],
        days: daysMap(...unlucky.slice(0, 4).map((id) => on(id, "2026-11-18", { runs: 1, succeeded: 1 })), ...others.filter((_, i) => i % 3 !== 0).map(({ id }) => on(id, "2026-11-18", { runs: 1, succeeded: 1 }))),
      })
      return of("source-stuck", findingsOf({ facts: f, now: week(), before: weekEarlier() }))
    }
    expect(told(1)).toBeUndefined()
    expect(told(12)).toBeUndefined()
  })

  it("names one that is far behind, however many are asked about", () => {
    const stuck = many(20, "gpt")
    const others = Array.from({ length: 12 }, (_, s) => many(12, `s${s}-`).map((id) => ({ id, source: `referral:site-${s}` }))).flat()
    const f = facts({
      customers: [...stuck.map((id) => customer(id, { source: "ai-assistant:chatgpt" })), ...others.map(({ id, source }) => customer(id, { source }))],
      days: daysMap(...stuck.slice(0, 2).map((id) => on(id, "2026-11-18", { runs: 1, succeeded: 1 })), ...others.filter((_, i) => i % 3 !== 0).map(({ id }) => on(id, "2026-11-18", { runs: 1, succeeded: 1 }))),
    })
    const found = findingsOf({ facts: f, now: week(), before: weekEarlier() })
    expect(found.filter((x) => x.finding.kind === "source-stuck").map((x) => x.finding.source)).toEqual(["ai-assistant:chatgpt"])
  })

  it("does not name a source a few people came from", () => {
    const f = facts({ customers: [...many(9, "gpt").map((id) => customer(id, { source: "ai-assistant:chatgpt" })), ...many(30, "goo").map((id) => customer(id))], days: daysMap(...many(30, "goo").map((id) => on(id, "2026-11-18", { runs: 1, succeeded: 1 }))) })
    expect(of("source-stuck", findingsOf({ facts: f, now: week(), before: weekEarlier() }))).toBeUndefined()
  })

  it("is who stayed long and made nothing, and where", () => {
    const f = facts({ customers: ["a", "b", "c", "d"].map((id) => customer(id, { createdAt: "2026-10-01T00:00:00Z" })), days: daysMap(on("d", "2026-11-18", { runs: 1, succeeded: 1 })) })
    const now = week({ visits: visitsMap(visits("a", { seconds: 3_000, editorSeconds: 2_800 }), visits("b", { seconds: 1_300 }), visits("c", { seconds: 1_200 }), visits("d", { seconds: 9_000 }), visits("staff", { seconds: 9_000 })) })
    const long = of("long-visits", findingsOf({ facts: f, now, before: weekEarlier({ visits: visitsMap(visits("a", { seconds: 1_200 })) }) }))!
    expect(long.finding).toMatchObject({ people: 3, before: 1, numbers: { minutes: 20, middleMinutes: 22 } })
    // d made something, and somebody who is no customer is nobody's finding.
    expect(long.everyone.map((p) => [p.userId, p.pattern])).toEqual([["a", "in-editor"], ["b", "elsewhere"], ["c", "elsewhere"]])
  })

  it("is who failed several times in a row, and who never came back", () => {
    const streak = (userId: string, over: object = {}) => ({ userId, failures: 3, from: "2026-11-18T10:00:00Z", to: "2026-11-18T10:05:00Z", ranAgain: false, cameBack: false, ...over })
    const f = facts({ customers: ["a", "b", "c"].map((id) => customer(id)) })
    const now = week({ visits: visitsMap(visits("a")), streaks: [streak("a", { failures: 7 }), streak("b", { cameBack: true }), streak("c", { ranAgain: true, cameBack: true }), streak("staff")] })
    const failed = of("failed-in-a-row", findingsOf({ facts: f, now, before: weekEarlier({ streaks: [streak("a")] }) }))!
    expect(failed.finding).toMatchObject({ people: 3, before: 1, numbers: { failures: 13, notBack: 1, inARow: 3 } })
    expect(failed.everyone.map((p) => [p.userId, p.pattern, p.failures])).toEqual([["a", "not-back", 7], ["b", "back-no-run", 3], ["c", "tried-again", 3]])
    // Nobody saw a: whether they came back is not known, so it is not said that everyone did.
    const unseen = of("failed-in-a-row", findingsOf({ facts: f, now: week({ streaks: now.streaks }), before: weekEarlier() }))!
    expect(unseen.everyone[0]).toMatchObject({ userId: "a", pattern: null })
    expect(unseen.finding.numbers).toEqual({ failures: 13, inARow: 3 })
  })

  it("is a payment that failed, a paying customer who may leave, a checkout left unpaid, and credits that ran out", () => {
    const f = facts({
      customers: [
        customer("unpaid", { createdAt: "2026-06-01T00:00:00Z" }),
        customer("fading", { createdAt: "2026-06-01T00:00:00Z" }),
        customer("steady", { createdAt: "2026-06-01T00:00:00Z" }),
        ...many(3, "empty").map((id) => customer(id, { createdAt: "2026-06-01T00:00:00Z", creditsLeft: 0 })),
      ],
      plans: new Map([["unpaid", plan({ paid: false, paymentFailed: true })], ["fading", plan()], ["steady", plan()]]),
      days: daysMap(
        // Came until two weeks ago, and nothing since.
        ...["2026-11-05", "2026-11-08"].map((d) => on("fading", d, { runs: 1, succeeded: 1 })),
        ...["2026-11-10", "2026-11-12", "2026-11-14", "2026-11-16", "2026-11-18", "2026-11-20", "2026-11-22"].map((d) => on("steady", d, { runs: 3, succeeded: 3 })),
        ...many(3, "empty").map((id) => on(id, "2026-11-19", { runs: 1, succeeded: 1, creditsUsed: 30, ownCreditsUsed: 30 })),
      ),
    })
    const found = findingsOf({ facts: f, now: week({ checkouts: [{ userId: "steady", at: "2026-11-18T10:00:00Z" }, { userId: "empty0", at: "2026-11-17T10:00:00Z" }, { userId: "staff", at: "2026-11-17T10:00:00Z" }] }), before: weekEarlier() })
    expect(of("payment-failed", found)!.everyone.map((p) => p.userId)).toEqual(["unpaid"])
    expect(of("checkout", found)!.everyone.map((p) => p.userId)).toEqual(["steady", "empty0"])
    expect(of("out-of-credits", found)!.everyone.map((p) => p.userId)).toEqual(["empty0", "empty1", "empty2"])
    expect(of("paying-at-risk", found)!.everyone.map((p) => p.userId)).toEqual(["fading"])
    // What matters most first: money already owed, then who pays and may leave, then the checkouts, then the rest.
    expect(found.map((x) => x.finding.kind)).toEqual(["payment-failed", "paying-at-risk", "checkout", "out-of-credits"])
  })

  it("is who became likely to leave in the week, against what was kept when it began", () => {
    const fading = (kept: ReadonlyMap<string, "high" | "medium" | "low" | null> | null, aha: FindingsInput["aha"] = null) => findingsOf({
      facts: facts({
        customers: [customer("fading", { createdAt: "2026-06-01T00:00:00Z" })],
        plans: new Map([["fading", plan()]]),
        days: daysMap(...["2026-11-05", "2026-11-08"].map((d) => on("fading", d, { runs: 1, succeeded: 1 }))),
      }),
      now: week({ risksBefore: kept }), before: weekEarlier(), aha,
    })
    expect(of("paying-at-risk", fading(new Map([["fading", "medium"]])))!.finding.people).toBe(1)
    // They already were when the week began; or nothing was kept then, so it cannot be told.
    expect(of("paying-at-risk", fading(new Map([["fading", "high"]])))).toBeUndefined()
    expect(of("paying-at-risk", fading(null))).toBeUndefined()
    // By the very rules of the kept score: having reached the step that goes with staying counts.
    expect(of("paying-at-risk", fading(new Map([["fading", "medium"]]), "second-day"))).toBeUndefined()
  })

  it("is asked of an account older than its days are kept as the night asks it: what it did then is not held against it", () => {
    const veteran = (over: Parameters<typeof facts>[0]) => findingsOf({
      facts: facts({
        today: "2027-06-07", now: Date.parse("2027-06-07T06:00:00Z"),
        customers: [customer("veteran", { createdAt: "2025-01-10T00:00:00Z", creditsLeft: 0 })],
        plans: new Map([["veteran", plan({ renewsOn: "2027-06-12", creditsRenewOn: "2027-06-12", usedShare: 0.1 })]]),
        // Failed all they ran lately; what worked is of days that are no longer kept.
        days: daysMap(...["2027-05-22", "2027-05-24", "2027-05-26"].map((d) => on("veteran", d, { runs: 1, failed: 1, asked: 1 }))),
        ...over,
      }),
      now: week({ risksBefore: new Map([["veteran", "low"]]) }), before: weekEarlier(), aha: "saved-workflow",
    })
    const without = of("paying-at-risk", veteran({}))
    const withOld = of("paying-at-risk", veteran({ oldDays: new Map([["veteran", { runs: 40, succeeded: 30, costUsd: 2 }]]) }))
    expect([without?.finding.people ?? 0, withOld?.finding.people ?? 0]).toEqual([1, 0])
  })

  it("does not say how things stand now of a week that ended long ago", () => {
    const f = facts({
      customers: [customer("unpaid", { createdAt: "2026-06-01T00:00:00Z" }), ...many(3, "empty").map((id) => customer(id, { createdAt: "2026-06-01T00:00:00Z", creditsLeft: 0 }))],
      plans: new Map([["unpaid", plan({ paid: false, paymentFailed: true })]]),
      days: daysMap(...many(3, "empty").map((id) => on(id, "2026-11-19", { runs: 1, succeeded: 1, creditsUsed: 30, ownCreditsUsed: 30 }))),
    })
    const now = week({ checkouts: [{ userId: "unpaid", at: "2026-11-18T10:00:00Z" }, { userId: "empty0", at: "2026-11-17T10:00:00Z" }] })
    expect(findingsOf({ facts: f, now, before: weekEarlier() }).map((x) => x.finding.kind)).toEqual(["payment-failed", "checkout", "out-of-credits"])
    expect(findingsOf({ facts: f, now, before: weekEarlier(), late: true }).map((x) => x.finding.kind)).toEqual(["checkout"])
  })

  it("is nobody whose organization paid for what they ran", () => {
    const f = facts({
      customers: many(3, "member").map((id) => customer(id, { createdAt: "2026-06-01T00:00:00Z", creditsLeft: 0 })),
      days: daysMap(...many(3, "member").map((id) => on(id, "2026-11-19", { runs: 4, succeeded: 4, creditsUsed: 300, ownCreditsUsed: 0 }))),
    })
    expect(of("out-of-credits", findingsOf({ facts: f, now: week(), before: weekEarlier() }))).toBeUndefined()
  })

  it("is nobody who may have visited before visits were kept, and nobody something still runs for", () => {
    const left = (visitsSince: string, ...more: Parameters<typeof on>[]) => of("left", findingsOf({
      facts: facts({
        visitsSince,
        customers: ["a", "b", "c"].map((id) => customer(id, { createdAt: "2026-06-01T00:00:00Z" })),
        days: daysMap(...["a", "b", "c"].map((id) => on(id, "2026-10-20", { runs: 5, succeeded: 5 })), ...more.map((m) => on(...m))),
      }),
      now: week(), before: weekEarlier(),
    }))
    expect(left("2026-10-17")!.finding).toMatchObject({ people: 3, before: null })
    expect(left("2026-10-10")!.finding).toMatchObject({ people: 3, before: 0 })
    expect(left("2026-10-18")).toBeUndefined()
    expect(left("2026-10-10", ["a", "2026-11-15", { runs: 9, succeeded: 9, asked: 0 }])).toBeUndefined()
  })

  it("is who left in the week: made something real, and did nothing for thirty days", () => {
    const made = (id: string, last: string, results: number) => on(id, last, { runs: results, succeeded: results })
    const f = facts({
      customers: ["a", "b", "c", "few", "payer"].map((id) => customer(id, { createdAt: "2026-06-01T00:00:00Z" })),
      days: daysMap(made("a", "2026-10-17", 5), made("b", "2026-10-20", 5), made("c", "2026-10-23", 5), made("few", "2026-10-20", 2), made("payer", "2026-10-20", 5)),
      plans: new Map([["payer", plan()]]),
    })
    const left = findingsOf({ facts: f, now: week(), before: weekEarlier() }).find((x) => x.finding.kind === "left")!
    expect(left.everyone.map((p) => p.userId)).toEqual(["a", "b", "c"])
    expect(left.finding.before).toBe(0)
  })

  it("is nobody who pays: a renewal that is not read as paid yet is no plan that ended", () => {
    const f = facts({
      customers: ["a", "b", "c"].map((id) => customer(id, { createdAt: "2026-06-01T00:00:00Z" })),
      days: daysMap(...["a", "b", "c"].map((id) => on(id, "2026-09-20", { runs: 5, succeeded: 5 }))),
      paidUntil: new Map(["a", "b", "c"].map((id) => [id, "2026-11-20"])),
      plans: new Map(["a", "b", "c"].map((id) => [id, plan()])),
    })
    expect(of("left", findingsOf({ facts: f, now: week(), before: weekEarlier() }))).toBeUndefined()
  })

  it("is who left when their plan ended, when they went quiet before it did: of either week, by what was paid", () => {
    const quiet = (id: string) => on(id, "2026-09-20", { runs: 5, succeeded: 5 })
    const f = facts({
      customers: ["a", "b", "c", "earlier", "still"].map((id) => customer(id, { createdAt: "2026-06-01T00:00:00Z" })),
      days: daysMap(...["a", "b", "c", "earlier", "still"].map(quiet)),
      paidUntil: new Map([["a", "2026-11-16"], ["b", "2026-11-20"], ["c", "2026-11-22"], ["earlier", "2026-11-12"], ["still", "2026-12-20"]]),
      plans: new Map([["still", plan()]]),
    })
    const left = of("left", findingsOf({ facts: f, now: week(), before: weekEarlier() }))!
    expect(left.everyone.map((p) => p.userId)).toEqual(["a", "b", "c"])
    expect(left.finding.before).toBe(1)
  })

  it("is not compared with a week from before visits were kept", () => {
    const f = (visitsSince: string | null) => facts({ visitsSince, customers: ["a", "b", "c"].map((id) => customer(id, { createdAt: "2026-10-01T00:00:00Z" })) })
    const now = week({ visits: visitsMap(...["a", "b", "c"].map((id) => visits(id, { seconds: 3_000 }))), checkouts: ["a", "b"].map((userId) => ({ userId, at: "2026-11-18T10:00:00Z" })) })
    const before = (visitsSince: string | null) => findingsOf({ facts: f(visitsSince), now, before: weekEarlier() }).map((x) => [x.finding.kind, x.finding.before])
    expect(before("2026-11-09")).toEqual([["checkout", 0], ["long-visits", 0]])
    expect(before("2026-11-10")).toEqual([["checkout", null], ["long-visits", null]])
    expect(before(null)).toEqual([["checkout", null], ["long-visits", null]])
  })

  it("does not say who never opened the editor, or never came back, of a week visits were not kept all through", () => {
    const people = many(6, "p")
    const streak = (userId: string) => ({ userId, failures: 3, from: "2026-11-18T10:00:00Z", to: "2026-11-18T10:05:00Z", ranAgain: userId === "p0", cameBack: false })
    const input = (visitsSince: string) => ({
      facts: facts({ visitsSince, customers: people.map((id) => customer(id)), days: daysMap(on("p5", "2026-11-18", { runs: 1 })) }),
      now: week({ visits: visitsMap(visits("p4", { openedEditor: true }), ...people.slice(0, 4).map((id) => visits(id))), streaks: people.slice(0, 3).map(streak) }), before: weekEarlier(),
    })
    const told = findingsOf(input("2026-11-18"))
    expect(of("nothing-made", told)!.finding.patterns).toEqual([{ key: "opened-no-run", people: 1 }, { key: "run-not-ended", people: 1 }])
    expect(of("failed-in-a-row", told)!.finding).toMatchObject({ patterns: [{ key: "tried-again", people: 1 }], numbers: { inARow: 3 } })
    expect(of("failed-in-a-row", told)!.finding.numbers).not.toHaveProperty("notBack")
    const whole = findingsOf(input("2026-11-16"))
    expect(of("nothing-made", whole)!.finding.patterns[0]).toEqual({ key: "never-opened-editor", people: 4 })
    expect(of("failed-in-a-row", whole)!.finding.numbers).toMatchObject({ notBack: 2 })
  })

  it("is never a long list", () => {
    const streak = (userId: string) => ({ userId, failures: 3, from: "2026-11-18T10:00:00Z", to: "2026-11-18T10:05:00Z", ranAgain: false, cameBack: false })
    const people = many(12, "p")
    const f = facts({
      customers: people.map((id) => customer(id, { creditsLeft: 0 })),
      plans: new Map([["p0", plan({ paid: false, paymentFailed: true })]]),
      days: daysMap(...people.map((id) => on(id, "2026-11-18", { creditsUsed: 5, ownCreditsUsed: 5 }))),
    })
    const now = week({ streaks: people.map(streak), checkouts: people.map((userId) => ({ userId, at: "2026-11-18T10:00:00Z" })), visits: visitsMap(...people.map((id) => visits(id, { seconds: 4_000 }))) })
    const found = findingsOf({ facts: f, now, before: weekEarlier() })
    expect(found).toHaveLength(MAX_FINDINGS)
    expect(new Set(found.map((x) => x.finding.key)).size).toBe(MAX_FINDINGS)
    // One payment that failed weighs less than any of the rest, and is never the one left out.
    expect(found.map((x) => x.finding.kind)).toContain("payment-failed")
  })
})
