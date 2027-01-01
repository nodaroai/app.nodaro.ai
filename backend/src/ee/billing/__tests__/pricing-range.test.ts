import { expect, it } from "vitest"
import { pricingRange } from "../pricing-range.js"

const now = Date.parse("2027-01-01T12:30:00Z")
it("defaults to seven rolling days and supports full history and shorter windows", () => {
  expect(pricingRange({}, now)?.since).toBe("2026-12-25T12:30:00.000Z")
  expect(pricingRange({ range: "all" }, now)?.since).toBeNull()
  for (const [range, hours] of [
    ["24h", 24],
    ["48h", 48],
    ["7d", 168],
    ["30d", 720],
  ] as const)
    expect(pricingRange({ range }, now)?.since).toBe(new Date(now - hours * 3600000).toISOString())
})
it("includes whole Israel dates across both daylight saving boundaries and clips today", () => {
  const custom = (from: string, to = from) => pricingRange({ range: "custom", from, to }, now)
  expect(custom("2026-03-27")).toEqual({
    since: "2026-03-26T22:00:00.000Z",
    until: "2026-03-27T21:00:00.000Z",
  })
  expect(custom("2026-10-25")).toEqual({
    since: "2026-10-24T21:00:00.000Z",
    until: "2026-10-25T22:00:00.000Z",
  })
  expect(custom("2027-01-01")?.until).toBe(new Date(now).toISOString())
  expect(custom("2026-02-30")).toBeNull()
  expect(custom("2026-12-31", "2026-12-30")).toBeNull()
  expect(custom("2027-01-02")).toBeNull()
})
