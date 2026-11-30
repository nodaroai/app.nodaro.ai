import { describe, expect, it } from "vitest"
import { AHA_ACTIONS, AHA_WORDS, ahaModel, didAction, firstWeek, reachedAha, type AhaPerson } from "../aha.js"
import { before, day } from "./fixtures.js"

const TODAY = "2026-11-28"
const SIGNED_UP = "2026-09-01"

const person = (id: string, over: Partial<AhaPerson> = {}): AhaPerson => ({ id, signedUpOn: SIGNED_UP, days: [], firstPaidOn: null, ...over })
const made = (on: string, over = {}) => day(on, { runs: 1, succeeded: 1, images: 1, ...over })

describe("the first week", () => {
  it("is seven days from signing up", () => {
    const days = [day("2026-08-31", { runs: 1 }), day("2026-09-01", { runs: 1 }), day("2026-09-07", { runs: 1 }), day("2026-09-08", { runs: 1 })]
    expect(firstWeek(person("a", { days })).map((d) => d.day)).toEqual(["2026-09-01", "2026-09-07"])
  })

  it("ends at the first payment: what came after it cannot have led to it", () => {
    const days = ["2026-09-01", "2026-09-03", "2026-09-04"].map((on) => made(on))
    expect(firstWeek(person("a", { days, firstPaidOn: "2026-09-03" })).map((d) => d.day)).toEqual(["2026-09-01"])
  })
})

describe("what counts as having done something", () => {
  it.each([
    ["first-result", [made("2026-09-01")], [day("2026-09-01", { runs: 1, failed: 1 })]],
    ["three-results", [made("2026-09-01", { succeeded: 3 })], [made("2026-09-01", { succeeded: 2 })]],
    ["ten-results", [made("2026-09-01", { succeeded: 6 }), made("2026-09-02", { succeeded: 4 })], [made("2026-09-01", { succeeded: 9 })]],
    ["first-video", [day("2026-09-01", { runs: 1, succeeded: 1, videos: 1 })], [made("2026-09-01")]],
    ["second-day", [made("2026-09-01"), day("2026-09-02", { runs: 1, failed: 1 })], [made("2026-09-01"), day("2026-09-02", { visits: 1 })]],
    ["saved-workflow", [day("2026-09-01", { workflows: 1 })], [made("2026-09-01")]],
    ["from-template", [day("2026-09-01", { workflows: 1, fromTemplate: 1 })], [day("2026-09-01", { workflows: 1 })]],
    ["shared", [day("2026-09-01", { shares: 1 })], [made("2026-09-01")]],
    ["invited", [day("2026-09-01", { invites: 1 })], [made("2026-09-01")]],
    ["long-visit", [day("2026-09-01", { visits: 2, visitSeconds: 1_800 })], [day("2026-09-01", { visits: 2, visitSeconds: 1_799 })]],
  ] as const)("%s", (action, yes, no) => {
    expect(didAction(action, yes)).toBe(true)
    expect(didAction(action, no)).toBe(false)
  })

  it("is worded in both languages", () => {
    for (const action of AHA_ACTIONS) {
      expect(AHA_WORDS[action].en.length).toBeGreaterThan(5)
      expect(AHA_WORDS[action].he).toMatch(/[\u0590-\u05FF]/)
    }
  })
})

/** So many people who made a video in the first week, of whom so many paid later, and the same without. */
function crowd(did: number, didPaid: number, not: number, notPaid: number): AhaPerson[] {
  const video = [day(SIGNED_UP, { runs: 1, succeeded: 1, videos: 1 })]
  const plain = [day(SIGNED_UP, { runs: 1, failed: 1 })]
  return [
    ...Array.from({ length: did }, (_, i) => person(`d${i}`, { days: video, firstPaidOn: i < didPaid ? "2026-09-20" : null })),
    ...Array.from({ length: not }, (_, i) => person(`n${i}`, { days: plain, firstPaidOn: i < notPaid ? "2026-09-20" : null })),
  ]
}

describe("the moment", () => {
  it("is the first-week action that goes with paying, when that is more than luck", () => {
    const model = ahaModel(crowd(100, 20, 400, 4), TODAY)
    expect(model).toMatchObject({ people: 500, payers: 24 })
    expect(["first-video", "first-result"]).toContain(model.moment)
    const row = model.rows.find((r) => r.action === "first-video")!
    expect(row.paid.a.share).toBeCloseTo(0.2, 6)
    expect(row.paid.b.share).toBeCloseTo(0.01, 6)
    expect(row.paidChance!).toBeLessThan(0.001)
  })

  it("is not named when too few paid, however big the difference looks", () => {
    expect(ahaModel(crowd(100, 5, 400, 0), TODAY).moment).toBeNull()
  })

  it("is not named when the difference could be luck", () => {
    expect(ahaModel(crowd(100, 10, 100, 9), TODAY).moment).toBeNull()
  })

  it("is not named for an action that goes with paying less", () => {
    expect(ahaModel(crowd(200, 2, 200, 40), TODAY).moment).toBeNull()
  })

  it("leaves out accounts too young to have had a first week and some time after it", () => {
    const young = Array.from({ length: 50 }, (_, i) => person(`y${i}`, { signedUpOn: before(TODAY, 13) }))
    expect(ahaModel(young, TODAY).people).toBe(0)
  })

  it("leaves out somebody who paid on the day they signed up", () => {
    expect(ahaModel([person("a", { firstPaidOn: SIGNED_UP })], TODAY).people).toBe(0)
  })
})

describe("until there is a moment", () => {
  it("shows the action that goes best with coming back, as a candidate", () => {
    const back = [made(SIGNED_UP), day("2026-09-03", { runs: 1, failed: 1 }), made("2026-09-15")]
    const gone = [made(SIGNED_UP)]
    const people = [
      ...Array.from({ length: 40 }, (_, i) => person(`b${i}`, { days: i < 30 ? back : [made(SIGNED_UP), day("2026-09-03", { runs: 1, failed: 1 })] })),
      ...Array.from({ length: 200 }, (_, i) => person(`g${i}`, { days: i < 6 ? [...gone, made("2026-09-20")] : gone })),
    ]
    const model = ahaModel(people, TODAY)
    expect(model.moment).toBeNull()
    expect(model.candidate).toBe("second-day")
  })

  it("asks about a visit only of accounts from after visits were kept", () => {
    const long = [day("2026-09-02", { visits: 1, visitSeconds: 4_000 })]
    const people = [person("before", { signedUpOn: "2026-08-20" }), person("after", { days: long }), person("after2")]
    const rowOf = (visitsSince: string | null | undefined) => ahaModel(people, TODAY, visitsSince).rows.find((r) => r.action === "long-visit")!
    expect([rowOf("2026-09-01").back.a.of, rowOf("2026-09-01").back.b.of]).toEqual([1, 1])
    expect([rowOf(undefined).back.a.of, rowOf(undefined).back.b.of]).toEqual([1, 2])
    expect([rowOf(null).back.a.of, rowOf(null).back.b.of]).toEqual([0, 0])
    // Every other action is asked of everyone.
    expect(ahaModel(people, TODAY, null).rows.find((r) => r.action === "first-result")!.back.b.of).toBe(3)
  })

  it("asks about coming back only of accounts a full month old", () => {
    const model = ahaModel(Array.from({ length: 10 }, (_, i) => person(`a${i}`, { signedUpOn: before(TODAY, 20) })), TODAY)
    expect(model).toMatchObject({ people: 10, askedBack: 0, candidate: null })
  })
})

describe("whether somebody reached it", () => {
  it("is whether they did it, whenever; and unknown until there is one", () => {
    expect(reachedAha({ moment: "first-video", candidate: "first-video" }, [day("2026-10-20", { videos: 1 })])).toBe(true)
    expect(reachedAha({ moment: null, candidate: "second-day" }, [day("2026-10-20", { visits: 1 })])).toBe(false)
    expect(reachedAha({ moment: null, candidate: null }, [])).toBeNull()
    // Of an account whose first days are no longer kept it is not said that it did not.
    expect(reachedAha({ moment: "first-video", candidate: "first-video" }, [], true)).toBeNull()
    expect(reachedAha({ moment: "first-video", candidate: "first-video" }, [day("2026-10-20", { videos: 1 })], true)).toBe(true)
  })
})
