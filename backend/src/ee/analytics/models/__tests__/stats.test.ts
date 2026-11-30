import { describe, expect, it } from "vitest"
import { compareShares, holm, median, normalCdf, peoplePerArm, round, shareOf, wilson } from "../stats.js"

describe("how sure a share is", () => {
  it("is Wilson's interval, as published", () => {
    // Newcombe 1998, "Two-sided confidence intervals for the single proportion", table I.
    const check = (r: number, n: number, low: number, high: number) => {
      const w = wilson(r, n)!
      expect(w.low).toBeCloseTo(low, 4)
      expect(w.high).toBeCloseTo(high, 4)
    }
    check(81, 263, 0.2553, 0.3662)
    check(15, 148, 0.0624, 0.1605)
    check(0, 20, 0, 0.1611)
    check(1, 29, 0.0061, 0.1718)
  })

  it("is nothing of nobody", () => {
    expect(wilson(0, 0)).toBeNull()
    expect(shareOf(0, 0)).toEqual({ count: 0, of: 0, share: null, sure: null })
  })
})

describe("the normal distribution", () => {
  it.each([[0, 0.5], [1.959964, 0.975], [-1.959964, 0.025], [1, 0.841345], [3, 0.99865]])("up to %s is %s", (z, p) => {
    expect(normalCdf(z)).toBeCloseTo(p, 5)
  })
})

describe("whether two shares differ", () => {
  it("is their difference with Newcombe's interval, as published", () => {
    // Newcombe 1998, "Interval estimation for the difference between independent proportions", method 10: 56/70 and 48/80.
    const c = compareShares(56, 70, 48, 80)
    expect(c.difference).toBeCloseTo(0.2, 6)
    expect(c.sure!.low).toBeCloseTo(0.0524, 3)
    expect(c.sure!.high).toBeCloseTo(0.3339, 3)
    expect(c.p!).toBeLessThan(0.01)
  })

  it("is not a difference when the two are the same", () => {
    const c = compareShares(10, 100, 10, 100)
    expect(c.difference).toBe(0)
    expect(c.p!).toBeCloseTo(1, 6)
    expect(c.sure!.low).toBeLessThan(0)
    expect(c.sure!.high).toBeGreaterThan(0)
  })

  it("cannot be said of nobody, or when nobody or everybody did", () => {
    expect(compareShares(0, 0, 5, 10)).toMatchObject({ difference: null, p: null })
    expect(compareShares(0, 10, 0, 10).p).toBeNull()
  })
})

describe("several questions at once", () => {
  it("makes each chance as big as asking that many makes it (Holm)", () => {
    const adjusted = holm([0.01, 0.04, 0.03, 0.005])
    expect(adjusted.map((p) => round(p!, 3))).toEqual([0.03, 0.06, 0.06, 0.02])
  })

  it("never makes a chance more than certain, and leaves the unknown alone", () => {
    expect(holm([0.9, null, 0.8])).toEqual([1, null, 1])
  })
})

describe("how many people a test needs", () => {
  it("is the textbook's answer", () => {
    // 10% to 15%, 95% / 80%: 686 each (Fleiss, without continuity correction).
    expect(peoplePerArm(0.1, 0.15)).toBe(686)
  })

  it("cannot be said when nothing would move", () => {
    expect(peoplePerArm(0.1, 0.1)).toBeNull()
    expect(peoplePerArm(0, 0.1)).toBeNull()
  })
})

describe("the rest", () => {
  it("finds the middle", () => {
    expect(median([])).toBeNull()
    expect(median([3, 1, 2])).toBe(2)
    expect(median([4, 1, 2, 3])).toBe(2.5)
  })

  it("rounds money as people do", () => {
    expect(round(1.005)).toBe(1.01)
    expect(round(-1.005)).toBe(-1.01)
    expect(Object.is(round(-0.001), 0)).toBe(true)
  })
})
