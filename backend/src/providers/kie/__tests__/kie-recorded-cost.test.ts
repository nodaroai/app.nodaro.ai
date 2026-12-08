/**
 * `kieRecordedCost` (billed-cost.ts): the task's bill when its record states
 * one, marked `provider_bill`; else the lane's own estimate under the basis it
 * names. `kieBilledCostUsd` is the same figure, as a number.
 */
import { describe, expect, it } from "vitest"
import { kieBilledCostUsd, kieCreditsUsd, kieRecordedCost } from "../billed-cost.js"

describe("kieRecordedCost", () => {
  it("a record that states the credits: that bill, marked provider_bill", () => {
    const record = { data: { creditsConsumed: 120 } }
    expect(kieRecordedCost(record, 9, "formula")).toEqual({ cost: kieCreditsUsd(120), costBasis: "provider_bill" })
    expect(kieRecordedCost(record, 9, "list_price")).toEqual({ cost: kieCreditsUsd(120), costBasis: "provider_bill" })
  })

  it("no record, or one with no figure: the estimate, under the basis named", () => {
    expect(kieRecordedCost(undefined, 0.5, "list_price")).toEqual({ cost: 0.5, costBasis: "list_price" })
    expect(kieRecordedCost({ data: { state: "success" } }, 0.7, "formula")).toEqual({ cost: 0.7, costBasis: "formula" })
  })

  it("kieBilledCostUsd is the same figure", () => {
    expect(kieBilledCostUsd({ data: { creditsConsumed: 120 } }, 9)).toBe(kieCreditsUsd(120))
    expect(kieBilledCostUsd(undefined, 9)).toBe(9)
  })
})
