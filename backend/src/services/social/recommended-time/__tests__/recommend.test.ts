import { describe, expect, it } from "vitest"
import { COUNTRY_TIME_ZONES } from "../countries.js"
import { keepsDistance, recommend, recommendDays, slotAt, slotName, type RecommendInput } from "../recommend.js"
import { SLOTS } from "../slots.js"
import { momentAt, wallClock } from "../zoned-time.js"

const NY = "America/New_York"
const ask = (network: string, now: string, more: Partial<RecommendInput> = {}) => recommend({ network, timeZone: NY, now: new Date(now), occupied: [], ...more })
const at = (...args: Parameters<typeof ask>) => ask(...args)?.at.toISOString()

describe("recommended time", () => {
  it.each([
    ["Instagram, two days", "instagram", "2026-12-29T07:00-05:00", {}, "2026-12-30T01:00:00.000Z"],
    ["a long video, two days", "youtube", "2027-01-04T09:00-05:00", { format: "long" }, "2027-01-05T16:00:00.000Z"],
    ["a long video, a week", "youtube", "2027-01-04T09:00-05:00", { format: "long", horizonHours: 168 }, "2027-01-10T16:00:00.000Z"],
    ["Instagram before the clock change", "instagram", "2027-03-13T09:00-05:00", {}, "2027-03-14T02:00:00.000Z"],
    ["Instagram after it", "instagram", "2027-03-20T09:00-04:00", {}, "2027-03-21T01:00:00.000Z"],
  ] as const)("%s", (_name, network, now, more, expected) => {
    expect(at(network, now, more)).toBe(expected)
  })

  it("with nothing in two days is the next one, and says so", () => {
    expect(ask("linkedin", "2027-01-08T16:00-05:00")).toMatchObject({ at: new Date("2027-01-11T14:00-05:00"), withinHorizon: false })
    expect(ask("instagram", "2026-12-29T07:00-05:00")?.withinHorizon).toBe(true)
  })

  it("has one time for each day that has any, the recommended one for its own day", () => {
    const now = new Date("2026-12-29T07:00-05:00")
    const input = { network: "linkedin", timeZone: NY, now, occupied: [] }
    const local = recommendDays(input, recommend(input)!.at).map((time) => new Date(wallClock(time.getTime(), NY)).toISOString().slice(5, 16))
    expect(local).toEqual(["12-29T15:00", "12-30T16:00", "12-31T15:00", "01-01T15:00", "01-04T14:00"])
    expect([COUNTRY_TIME_ZONES["US-TX"], COUNTRY_TIME_ZONES["US-CA"], COUNTRY_TIME_ZONES["CA-BC"], COUNTRY_TIME_ZONES.US]).toEqual(["America/Chicago", "America/Los_Angeles", "America/Vancouver", NY])
    expect(Object.keys(COUNTRY_TIME_ZONES).filter((code) => code.startsWith("US-"))).toHaveLength(51)
  })

  it("is the same local hour in every country", () => {
    const now = "2026-12-29T00:00Z"
    const hour = (timeZone: string) => new Date(wallClock(ask("instagram", now, { timeZone })!.at.getTime(), timeZone)).getUTCHours()
    expect(["America/New_York", "Europe/Paris", "Asia/Jerusalem", "Asia/Tokyo"].map(hour)).toEqual([20, 20, 20, 20])
  })

  it("joins a slot that is already open at the next quarter of an hour, 15 minutes away at least", () => {
    expect(at("instagram", "2026-12-29T20:07-05:00", { horizonHours: 4 })).toBe("2026-12-30T01:30:00.000Z")
    expect(at("instagram", "2026-12-29T19:50-05:00", { horizonHours: 4 })).toBe("2026-12-30T01:15:00.000Z")
    expect(at("instagram", "2026-12-29T20:15:20-05:00", { horizonHours: 4 })).toBe("2026-12-30T01:45:00.000Z")
    // Too late for tonight's: tomorrow's.
    expect(at("instagram", "2026-12-29T20:50-05:00")).toBe("2026-12-31T01:00:00.000Z")
  })

  it("keeps four hours from the account's other posts: in the same slot first, else the next one", () => {
    const now = "2026-12-29T07:00-05:00"
    // 15:30 leaves 19:30 and later free; 20:00 stays.
    expect(at("instagram", now, { occupied: [new Date("2026-12-29T15:30-05:00")] })).toBe("2026-12-30T01:00:00.000Z")
    // 16:30 leaves only 20:30.
    expect(at("instagram", now, { occupied: [new Date("2026-12-29T16:30-05:00")] })).toBe("2026-12-30T01:30:00.000Z")
    expect(at("instagram", now, { occupied: [new Date("2026-12-29T20:00-05:00")] })).toBe("2026-12-31T01:00:00.000Z")
    expect(at("instagram", now, { occupied: [new Date("2026-12-29T20:00-05:00")], spacingMs: 30 * 60_000 })).toBe("2026-12-30T00:30:00.000Z")
  })

  it("is none when the week is full, or the network has no hours", () => {
    const now = new Date("2026-12-29T12:00Z")
    const occupied = Array.from({ length: 60 }, (_, i) => new Date(now.getTime() + i * 3 * 3_600_000))
    expect(recommend({ network: "instagram", timeZone: NY, now, occupied })).toBeNull()
    expect(ask("telegram", "2026-12-29T12:00Z")).toBeNull()
  })

  it("always lies in the slot it names, keeps its distance, and is ahead, for every country and network", () => {
    const now = new Date("2027-03-27T21:40Z") // Europe changes its clocks within hours.
    const occupied = [new Date("2027-03-28T18:00Z")]
    for (const timeZone of new Set(Object.values(COUNTRY_TIME_ZONES))) {
      for (const [network, format] of [["instagram"], ["facebook"], ["linkedin"], ["x"], ["tiktok"], ["youtube", "long"], ["youtube", "short"]] as const) {
        const found = recommend({ network, format, timeZone, now, occupied })
        expect(found, `${timeZone} ${network}`).not.toBeNull()
        expect(slotAt(found!.at, network, format, timeZone)).toBe(found!.slot)
        expect(keepsDistance(found!.at, occupied)).toBe(true)
        expect(found!.at.getTime() - now.getTime()).toBeGreaterThanOrEqual(15 * 60_000)
      }
    }
  })
})

describe("wall clocks", () => {
  const wall = (text: string) => Date.parse(`${text}Z`)
  it("skips an hour that does not exist and takes the first of one that comes twice", () => {
    expect(momentAt(wall("2027-03-14T02:30"), NY)).toBeNull()
    expect(momentAt(wall("2027-11-07T01:30"), NY)).toBe(Date.parse("2027-11-07T01:30-04:00"))
    expect(momentAt(wall("2027-07-01T12:00"), "Asia/Kathmandu")).toBe(Date.parse("2027-07-01T12:00+05:45"))
  })
})

describe("the slot table", () => {
  it("never holds two slots of one network at one time, and names each one apart", () => {
    const hours = SLOTS.flatMap((slot) => slot.days.map((day) => ({ ...slot, day, key: `${slot.network} ${slot.format ?? ""} ${day}` })))
    for (const a of hours) expect(hours.filter((b) => a.key === b.key && a.start < b.end && b.start < a.end)).toHaveLength(1)
    expect(new Set(SLOTS.map(slotName)).size).toBe(SLOTS.length)
  })
})
