import { describe, expect, it } from "vitest"
import { LOAD_RATE_ANCHORS } from "../load-rate.js"
import { MIN_PURCHASE_USD, PACKS_ON_SALE, packOnSale } from "../packs-on-sale.js"
import { TOP_UPS } from "../stripe-config.js"

describe("the packs on sale", () => {
  it("are the three packs, with nothing under the smallest; the former packs are mapped and not sold", () => {
    expect(PACKS_ON_SALE).toEqual(LOAD_RATE_ANCHORS)
    expect(MIN_PURCHASE_USD).toBe(25)
    expect(Object.entries(TOP_UPS).filter(([id]) => packOnSale(id)).map(([, credits]) => credits)).toEqual([8000, 25000, 52000])
    expect(Object.entries(TOP_UPS).filter(([id]) => !packOnSale(id)).map(([, credits]) => credits)).toEqual([3300, 8500, 17500, 36000])
  })
})
