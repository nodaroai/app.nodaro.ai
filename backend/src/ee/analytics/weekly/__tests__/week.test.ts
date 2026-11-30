import { describe, expect, it } from "vitest"
import { isWeek, lastDayOf, lastWeek, weekAfter, weekBefore, weekOf, weekRange, weekWords } from "../week.js"

describe("a week", () => {
  it("is named by its Monday, whatever day of it is asked", () => {
    for (const day of ["2026-11-16", "2026-11-19", "2026-11-22"]) expect(weekOf(day)).toBe("2026-11-16")
    expect(weekOf("2026-11-23")).toBe("2026-11-23")
    // A Monday is a Monday in any year, also before 1970.
    expect(weekOf("1969-12-31")).toBe("1969-12-29")
    expect(new Date(`${weekOf("2031-05-07")}T00:00:00Z`).getUTCDay()).toBe(1)
  })

  it("runs from one Monday up to the next", () => {
    expect(weekRange("2026-11-16")).toEqual({ week: "2026-11-16", from: "2026-11-16T00:00:00.000Z", to: "2026-11-23T00:00:00.000Z" })
    expect(lastDayOf("2026-11-16")).toBe("2026-11-22")
    expect(weekBefore("2026-11-16")).toBe("2026-11-09")
    expect(weekBefore("2026-11-16", 4)).toBe("2026-10-19")
    expect(weekAfter("2026-12-28")).toBe("2027-01-04")
  })

  it("is the last one that is over", () => {
    expect(lastWeek(Date.parse("2026-11-23T00:00:00Z"))).toBe("2026-11-16")
    expect(lastWeek(Date.parse("2026-11-29T23:59:59Z"))).toBe("2026-11-16")
    expect(lastWeek(Date.parse("2026-11-22T23:59:59Z"))).toBe("2026-11-09")
  })

  it("is a real Monday and nothing else", () => {
    expect(isWeek("2026-11-16")).toBe(true)
    for (const not of ["2026-11-17", "2026-02-30", "16-11-2026", "", "2026-11-16T00:00:00Z"]) expect(isWeek(not), not).toBe(false)
  })

  it("is said in English and in Hebrew with its year, and with both months, or both years, when it has two", () => {
    expect(weekWords("2026-11-16")).toEqual({ en: "16–22 Nov 2026", he: "16 עד 22 בנובמבר 2026" })
    expect(weekWords("2026-11-30")).toEqual({ en: "30 Nov – 6 Dec 2026", he: "30 בנובמבר עד 6 בדצמבר 2026" })
    expect(weekWords("2026-12-28")).toEqual({ en: "28 Dec 2026 – 3 Jan 2027", he: "28 בדצמבר 2026 עד 3 בינואר 2027" })
  })
})
