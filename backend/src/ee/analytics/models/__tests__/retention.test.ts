import { describe, expect, it } from "vitest"
import { retentionOf, STRETCHES, type RetentionPerson } from "../retention.js"
import { before, day } from "./fixtures.js"

const TODAY = "2026-11-28"
const person = (id: string, signedUpOn: string, activeOn: readonly string[], source = "google"): RetentionPerson => ({
  id, signedUpOn, source, days: activeOn.map((on) => day(on, { userId: id, runs: 1, succeeded: 1 })),
})

describe("who is still here", () => {
  it("counts each 30 days after signing up", () => {
    const { all } = retentionOf([
      person("a", "2026-05-01", ["2026-05-01", "2026-05-31", "2026-07-15"]),
      person("b", "2026-05-01", ["2026-05-02"]),
    ], TODAY)
    expect(all.people).toBe(2)
    // a: days 0, 30 and 75 → stretches 0, 1 and 2.
    expect(all.stretches.map((s) => [s.count, s.of])).toEqual([[2, 2], [1, 2], [1, 2], [0, 2], [0, 2], [0, 2]])
  })

  it("asks a stretch only of people who lived through all of it", () => {
    const { all } = retentionOf([person("a", before(TODAY, 59), [before(TODAY, 59), before(TODAY, 10)]), person("b", before(TODAY, 60), [before(TODAY, 20)])], TODAY)
    expect(all.stretches[0]).toMatchObject({ count: 1, of: 2 })
    expect(all.stretches[1]).toMatchObject({ count: 1, of: 1 })
    expect(all.stretches[2]).toMatchObject({ count: 0, of: 0, share: null })
  })

  it("counts runs alone, so a month from before visits were kept is asked what later ones are", () => {
    const visitor: RetentionPerson = { id: "v", signedUpOn: "2026-05-01", source: "google", days: [day("2026-06-05", { visits: 1 })] }
    expect(retentionOf([visitor], TODAY).all.stretches[1]).toMatchObject({ count: 0, of: 1 })
  })

  it("groups by the month they signed up in and by where they came from", () => {
    const r = retentionOf([person("a", "2026-08-30", []), person("b", "2026-09-01", []), person("c", "2026-09-30", [], "youtube"), person("d", "2026-09-02", [])], TODAY)
    expect(r.byMonth.map((m) => [m.key, m.people])).toEqual([["2026-08", 1], ["2026-09", 3]])
    expect(r.bySource.map((m) => [m.key, m.people])).toEqual([["google", 3], ["youtube", 1]])
    expect(r.byMonth[0]!.stretches).toHaveLength(STRETCHES)
    expect(r.monthsOfSource.google!.map((m) => [m.key, m.people])).toEqual([["2026-08", 1], ["2026-09", 2]])
    expect(r.monthsOfSource.youtube!.map((m) => [m.key, m.people])).toEqual([["2026-09", 1]])
  })

  it("is empty of nobody", () => {
    expect(retentionOf([], TODAY)).toMatchObject({ all: { people: 0 }, byMonth: [], bySource: [], monthsOfSource: {} })
  })
})
