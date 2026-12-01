import { describe, expect, it } from "vitest"
import { compareRates, countsByPopup, measurementYes, rate, SHOWS_TO_READ, type ConsentCountRow } from "../popup-rates"

describe("countsByPopup", () => {
  it("files each count under its popup and version, the hyphenated events by name", () => {
    const rows: ConsentCountRow[] = [
      { mode: "in", version: 1, event: "shown", count: 120 },
      { mode: "in", version: 1, event: "accept", count: 40 },
      { mode: "in", version: 1, event: "custom-measure", count: 3 },
      { mode: "in", version: 1, event: "custom-none", count: 2 },
      { mode: "in", version: 2, event: "reject", count: 9 },
      { mode: "no", version: 2, event: "browsed", count: 70 },
      { mode: "no", version: 2, event: "welcome", count: 1 },
    ]
    const byPopup = countsByPopup(rows)
    expect(byPopup.in[1]).toEqual({ shown: 120, accept: 40, reject: 0, customMeasure: 3, customNone: 2, browsed: 0, welcome: 0 })
    expect(byPopup.in[2]).toMatchObject({ reject: 9, shown: 0 })
    expect(byPopup.no[2]).toMatchObject({ browsed: 70, welcome: 1 })
    expect(byPopup.no[1]).toBeUndefined()
  })

  it("adds up a count that comes twice, and leaves out what it does not know", () => {
    const rows = [
      { mode: "in", version: 2, event: "shown", count: 5 },
      { mode: "in", version: 2, event: "shown", count: 6 },
      { mode: "out", version: 2, event: "shown", count: 99 },
      { mode: "in", version: 2, event: "maybe", count: 99 },
    ] as unknown as ConsentCountRow[]
    const byPopup = countsByPopup(rows)
    expect(byPopup.in[2]?.shown).toBe(11)
    expect(Object.keys(byPopup)).toEqual(["in", "no"])
  })
})

describe("rate", () => {
  it("is the part over the shows, and none before anything was shown", () => {
    expect(rate(0, 0)).toBeNull()
    expect(rate(3, 0)).toBeNull()
    expect(rate(30, 120)).toBe(0.25)
  })
})

describe("measurementYes", () => {
  it("counts every way the banner turned measurement on", () => {
    expect(measurementYes({ shown: 100, accept: 30, reject: 50, customMeasure: 5, customNone: 10, browsed: 0, welcome: 2 })).toBe(37)
  })
})

describe("compareRates", () => {
  it("gives version b's rate minus a's, with its 95% interval", () => {
    const result = compareRates({ part: 200, shown: 400 }, { part: 240, shown: 400 })
    expect(result).not.toBeNull()
    expect(result!.diff).toBeCloseTo(0.1, 10)
    expect(Math.abs(result!.low - 0.0313)).toBeLessThan(0.001)
    expect(Math.abs(result!.high - 0.1687)).toBeLessThan(0.001)
  })

  it("is negative when b's rate is lower, and none while either version has no shows", () => {
    expect(compareRates({ part: 240, shown: 400 }, { part: 200, shown: 400 })!.diff).toBeCloseTo(-0.1, 10)
    expect(compareRates({ part: 0, shown: 0 }, { part: 5, shown: 10 })).toBeNull()
    expect(compareRates({ part: 5, shown: 10 }, { part: 0, shown: 0 })).toBeNull()
  })

  it("gives none when a version counts more answers than shows: the counts do not add up, and nothing is clamped", () => {
    expect(compareRates({ part: 450, shown: 400 }, { part: 200, shown: 400 })).toBeNull()
    expect(compareRates({ part: 200, shown: 400 }, { part: 401, shown: 400 })).toBeNull()
  })

  it("gives none while neither version has a single deciding answer", () => {
    expect(compareRates({ part: 0, shown: 400 }, { part: 0, shown: 380 })).toBeNull()
    // One version with answers is a real difference.
    expect(compareRates({ part: 0, shown: 400 }, { part: 4, shown: 400 })!.diff).toBeCloseTo(0.01, 10)
  })

  it("reads the result at 400 shows a version", () => {
    expect(SHOWS_TO_READ).toBe(400)
  })
})
