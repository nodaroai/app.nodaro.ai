import { describe, expect, it } from "vitest"
import { checkRisk, momentsBetween, type RiskPerson } from "../risk-check.js"
import { before, day, good } from "./fixtures.js"

const AT = "2026-09-29"

const person = (id: string, days: RiskPerson["days"], signedUpOn = "2026-01-01"): RiskPerson => ({ id, signedUpOn, days: [...days].sort((a, b) => (a.day < b.day ? -1 : 1)) })
/** Came every few days until that morning. */
const steady = (id: string, after: RiskPerson["days"] = []) => person(id, [...[25, 22, 19, 16, 13, 10, 7, 4, 1].map((d) => good(AT, d, 3)), ...after])
/** Last came three weeks before it. */
const fading = (id: string, after: RiskPerson["days"] = []) => person(id, [good(AT, 24), good(AT, 21), ...after])
const on = (daysAfter: number) => day(before(AT, -daysAfter), { runs: 1, succeeded: 1 })

const bands = (people: readonly RiskPerson[], visitsSince?: string | null) =>
  Object.fromEntries(checkRisk(people, [AT], visitsSince).bands.map((b) => [b.risk, [b.left.count, b.left.of]]))

describe("the days asked about", () => {
  it("are thirty apart, each with thirty whole days from it on, back to the first month there is", () => {
    expect(momentsBetween("2026-06-01", "2026-11-28")).toEqual(["2026-07-01", "2026-07-31", "2026-08-30", "2026-09-29", "2026-10-29"])
    expect(momentsBetween("2026-06-02", "2026-11-28")[0]).toBe("2026-07-31")
    expect(momentsBetween("2026-11-01", "2026-11-28")).toEqual([])
  })
})

describe("who was marked, and whether they left", () => {
  it("is who was not new and had not left that morning, by what was known then", () => {
    expect(bands([steady("a"), fading("b")])).toEqual({ high: [1, 1], medium: [0, 0], low: [1, 1] })
    const gone = person("gone", [good(AT, 60)])
    const fresh = person("fresh", [good(AT, 1)], before(AT, 3))
    expect(bands([gone, fresh])).toEqual({ high: [0, 0], medium: [0, 0], low: [0, 0] })
  })

  it("is told that morning: what was done on the day itself is not known yet, and is staying", () => {
    // The very run would have made the risk low.
    expect(bands([fading("b", [on(0)])])).toEqual({ high: [0, 1], medium: [0, 0], low: [0, 0] })
  })

  it("is whoever did anything in the thirty days from it on, also what ran by itself", () => {
    expect(bands([fading("b", [on(29)])]).high).toEqual([0, 1])
    expect(bands([fading("b", [on(30)])]).high).toEqual([1, 1])
    expect(bands([fading("b", [day(before(AT, -5), { asked: 0, runs: 2, succeeded: 2 })])]).high).toEqual([0, 1])
  })

  it("is by runs alone where the month before began before visits were kept, before it and after it", () => {
    const visited = day(before(AT, 2), { visits: 1, visitSeconds: 60 })
    const back = day(before(AT, -3), { visits: 1, visitSeconds: 60 })
    const b = person("b", [good(AT, 24), good(AT, 21), visited, back])
    // Kept all along: they came two days before, and came back.
    expect(bands([b], "2026-01-01")).toEqual({ high: [0, 0], medium: [0, 0], low: [0, 1] })
    // Kept from the middle of the month before on: as if there were none.
    expect(bands([b], before(AT, 10))).toEqual({ high: [1, 1], medium: [0, 0], low: [0, 0] })
    expect(bands([b], null)).toEqual({ high: [1, 1], medium: [0, 0], low: [0, 0] })
  })

  it("is asked of a day's people once, and of everyone on every day", () => {
    const twice = checkRisk([fading("b")], [AT, AT])
    expect(twice.bands.find((x) => x.risk === "high")!.left).toMatchObject({ count: 2, of: 2 })
    expect(checkRisk([fading("b")], []).bands.every((x) => x.left.of === 0)).toBe(true)
  })

  it("is by score too, the last step up to a hundred", () => {
    const { byScore } = checkRisk([steady("a"), fading("b")], [AT])
    expect(byScore.map((s) => [s.from, s.to])).toEqual([[0, 19], [20, 39], [40, 59], [60, 79], [80, 100]])
    expect(byScore.reduce((sum, s) => sum + s.left.of, 0)).toBe(2)
  })
})

describe("whether the risk is real", () => {
  const many = (n: number, of: (id: string) => RiskPerson) => Array.from({ length: n }, (_, i) => of(`p${i}`))

  it("is said once enough were marked and enough left: marked ones left more often, and not by chance", () => {
    const real = checkRisk([...many(30, (id) => fading(id)), ...many(30, (id) => steady(id, [on(3)]))], [AT])
    expect(real.holds).toBe(true)
    expect(real.highAgainstRest).toMatchObject({ a: { count: 30, of: 30 }, b: { count: 0, of: 30 }, difference: 1 })
  })

  it("is not, when those who were not marked left as often, or more", () => {
    expect(checkRisk([...many(30, (id) => fading(id)), ...many(30, (id) => steady(id))], [AT]).holds).toBe(false)
    expect(checkRisk([...many(30, (id) => fading(id, [on(2)])), ...many(30, (id) => steady(id))], [AT]).holds).toBe(false)
  })

  it("cannot be told of a few", () => {
    expect(checkRisk([...many(19, (id) => fading(id)), ...many(30, (id) => steady(id, [on(3)]))], [AT]).holds).toBeNull()
    expect(checkRisk([...many(30, (id) => fading(id, [on(2)])), ...many(9, (id) => steady(id))], [AT]).holds).toBeNull()
    expect(checkRisk([], [AT]).holds).toBeNull()
  })
})
