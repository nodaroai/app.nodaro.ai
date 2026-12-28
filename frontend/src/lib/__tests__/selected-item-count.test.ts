/**
 * The estimate's count of what an edge's selector keeps (`selectedItemCount`,
 * @nodaro/render-rules) is the run's own walk (`selectListItems`,
 * @nodaro/shared) counted in arithmetic: equal for every length and selector,
 * a range's step read by the one helper both use (`selectorRangeStep`), and
 * no list built, so a count multiplied through nested fan-outs costs nothing.
 */
import { describe, expect, it, vi } from "vitest"
import { keepsAsManyOfLonger, selectedItemCount } from "@nodaro/render-rules"
import { selectListItems, type SelectorFields } from "@nodaro/shared/workflow"

describe("selectedItemCount", () => {
  const SELECTORS: Array<SelectorFields | undefined> = [
    undefined,
    {},
    { selectorMode: "range" },
    { rangeFrom: "2" },
    { rangeFrom: "2", rangeTo: "last-1" },
    { rangeFrom: "last", rangeTo: "1", rangeStep: -1 },
    { rangeFrom: "last-2", rangeTo: "2", rangeStep: -2 },
    { rangeFrom: "1", rangeTo: "last", rangeStep: 2 },
    { rangeFrom: "1", rangeTo: "last", rangeStep: 3 },
    { rangeFrom: "3", rangeTo: "1" },
    { rangeFrom: "1", rangeTo: "3", rangeStep: -1 },
    { rangeFrom: "1", rangeTo: "last", rangeStep: 0 },
    { rangeFrom: "1", rangeTo: "last", rangeStep: 0.5 },
    { rangeFrom: "1", rangeTo: "last", rangeStep: 2.5 },
    { rangeFrom: "1", rangeTo: "last", rangeStep: "2" as unknown as number },
    { rangeFrom: "last", rangeTo: "1", rangeStep: "-2" as unknown as number },
    { rangeFrom: "last", rangeTo: "1", rangeStep: null as unknown as number },
    { rangeFrom: "1", rangeTo: "last", rangeStep: "abc" as unknown as number },
    { rangeFrom: "2", rangeTo: "1", rangeStep: Number.NaN },
    { rangeFrom: "1", rangeTo: "2", rangeStep: Number.NaN },
    { rangeFrom: "nope", rangeTo: "", rangeStep: 1 },
    { rangeFrom: "40", rangeTo: "50" },
    { selectorMode: "list", listExpression: "" },
    { selectorMode: "list", listExpression: "1" },
    { selectorMode: "list", listExpression: "1,3,last" },
    { selectorMode: "list", listExpression: "1,1,2" },
    { selectorMode: "list", listExpression: "2..last" },
    { selectorMode: "list", listExpression: "last..1:-2" },
    { selectorMode: "list", listExpression: "1..last:3, last-1" },
    { selectorMode: "list", listExpression: "3..1" },
    { selectorMode: "list", listExpression: "1..3:0" },
    { selectorMode: "list", listExpression: "99" },
    { selectorMode: "list", listExpression: "1,,2" },
    { selectorMode: "list", listExpression: "bogus" },
    // Of two items it keeps as many as of a very long list, and more of five.
    { selectorMode: "list", listExpression: "last-4..5, 1..4" },
  ]

  it("equals selectListItems' count for every length and selector", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      for (let n = 0; n <= 30; n++) {
        const items = Array.from({ length: n }, (_, i) => `item-${i + 1}`)
        for (const sel of SELECTORS) {
          expect(selectedItemCount(n, sel), `${n} items, ${JSON.stringify(sel)}`).toBe(selectListItems(items, sel).length)
        }
      }
    } finally {
      warn.mockRestore()
    }
  })

  it("says whether it keeps as many of every longer list", () => {
    for (let n = 1; n <= 20; n++) for (const sel of SELECTORS) {
      const same = Array.from({ length: 200 }, (_, more) => selectedItemCount(n + more, sel)).every((count) => count === selectedItemCount(n, sel))
      expect(keepsAsManyOfLonger(n, sel), `${n} items, ${JSON.stringify(sel)}`).toBe(same)
    }
  })

  it("counts a list too long to build (past what an array can hold) without building it", () => {
    const n = 2 ** 33
    expect(() => Array.from({ length: n })).toThrow(RangeError)
    expect(selectedItemCount(n, undefined)).toBe(n)
    expect(selectedItemCount(n, { rangeFrom: "1", rangeTo: "last", rangeStep: 2 })).toBe(n / 2)
    expect(selectedItemCount(n, { rangeFrom: "last-9", rangeTo: "last" })).toBe(10)
    expect(selectedItemCount(n, { selectorMode: "list", listExpression: "1..last:4, last" })).toBe(n / 4 + 1)
  })

  it("no items, or a length that is not a count: none; a length past the largest exact integer counts as it", () => {
    expect(selectedItemCount(0, undefined)).toBe(0)
    expect(selectedItemCount(Number.NaN, undefined)).toBe(0)
    expect(selectedItemCount(-3, undefined)).toBe(0)
    expect(selectedItemCount(Number.POSITIVE_INFINITY, undefined)).toBe(Number.MAX_SAFE_INTEGER)
  })
})
