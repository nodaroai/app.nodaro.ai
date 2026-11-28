import { describe, expect, it } from "vitest"
import { ALL_TIME, customRange, isAllTime, presetRange } from "../signup-range"

const NOW = new Date(2026, 10, 28, 15, 30).getTime()

describe("the sign-up range", () => {
  it("today starts at local midnight; the day presets count back from now; all time is open", () => {
    expect(presetRange("today", NOW)).toEqual({ from: new Date(2026, 10, 28).toISOString(), to: null })
    expect(presetRange("7d", NOW)).toEqual({ from: new Date(NOW - 7 * 86_400_000).toISOString(), to: null })
    expect(presetRange("30d", NOW)).toEqual({ from: new Date(NOW - 30 * 86_400_000).toISOString(), to: null })
    expect(presetRange("all", NOW)).toBe(ALL_TIME)
    expect(isAllTime(ALL_TIME)).toBe(true)
  })

  it("From and To are local days, To's whole day included; either may be left empty", () => {
    expect(customRange("2026-11-01", "2026-11-03")).toEqual({
      from: new Date(2026, 10, 1).toISOString(),
      to: new Date(2026, 10, 4).toISOString(),
    })
    expect(customRange("", "2026-11-03")).toEqual({ from: null, to: new Date(2026, 10, 4).toISOString() })
    expect(customRange("2026-11-03", "2026-11-03")).toEqual({
      from: new Date(2026, 10, 3).toISOString(),
      to: new Date(2026, 10, 4).toISOString(),
    })
    expect(customRange("", "")).toEqual(ALL_TIME)
  })

  it("refuses a To before From", () => {
    expect(customRange("2026-11-05", "2026-11-03")).toBeNull()
  })
})
