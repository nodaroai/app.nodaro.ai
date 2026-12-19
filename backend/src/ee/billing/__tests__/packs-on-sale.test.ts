import { describe, expect, it } from "vitest"
import { LOAD_RATE_ANCHORS, MIN_LOAD_USD } from "../load-rate.js"
import { MIN_PURCHASE_USD, PACKS_ON_SALE, packOnSale } from "../packs-on-sale.js"
import { TOP_UPS } from "../stripe-config.js"

describe("the packs on sale while the catalogue names no Starter plan", () => {
  it("are the packs and the minimum of before", () => {
    expect(PACKS_ON_SALE).toEqual(LOAD_RATE_ANCHORS)
    expect(MIN_PURCHASE_USD).toBe(MIN_LOAD_USD)
    for (const id of Object.keys(TOP_UPS)) expect(packOnSale(id), id).toBe(true)
  })
})
