import { expect, it } from "vitest"
import { chargedPricing } from "../tools/models.js"

it("omits refused price rows while preserving ordinary catalog fallback and charged prices", () => {
  const rows = ["seedance-2-0-extend:8s:720p", "fallback", "available"].map(identifier => ({ identifier, credits: 10 }))
  expect(chargedPricing(rows, {
    credits: id => id === "available" ? 11 : undefined,
    refuses: id => id === rows[0]!.identifier,
    rate: () => undefined,
  })).toEqual([rows[1], { identifier: "available", credits: 11 }])
})
