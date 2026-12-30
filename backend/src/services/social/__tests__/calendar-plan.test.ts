import { describe, expect, it } from "vitest"
import { calendarAction, calendarFile, calendarMoments, calendarNetwork, calendarPayload, draftReason, slotsAhead, validTimeZone, type CalendarFile } from "../calendar-plan.js"

const TALL: CalendarFile = { type: "video", url: "https://m.test/tall.mp4", shape: "tall" }
const WIDE: CalendarFile = { type: "video", url: "https://m.test/wide.mp4", shape: "wide" }
const PICTURE: CalendarFile = { type: "photo", url: "https://m.test/p.png" }
const file = (platform: string, files: CalendarFile[], asked?: "tall" | "wide") => calendarFile(calendarNetwork(platform)!, files, asked)

describe("the file an account gets", () => {
  it("is the shape its network shows best, or the one that was asked for", () => {
    expect(file("tiktok", [WIDE, TALL])).toBe(TALL)
    expect(file("youtube", [TALL, WIDE])).toBe(WIDE)
    expect(file("youtube", [TALL, WIDE], "tall")).toBe(TALL)
  })
  it("falls back to the only video, then to a picture where the network takes one", () => {
    expect(file("tiktok", [WIDE])).toBe(WIDE)
    expect(file("x", [PICTURE])).toBe(PICTURE)
    expect(file("tiktok", [PICTURE])).toBe(PICTURE)
    expect(file("youtube", [PICTURE])).toBeNull()
  })
  it("names the post as the network does", () => {
    expect(calendarAction("youtube", TALL)).toBe("upload-short")
    expect(calendarAction("youtube", WIDE)).toBe("upload-video")
    expect(calendarAction("instagram", TALL)).toBe("post-reel")
    expect(calendarAction("linkedin", null)).toBe("post-text")
    expect(calendarAction("tiktok", PICTURE)).toBe("post-image")
    expect(calendarAction("tiktok", TALL)).toBe("post-video")
  })
})

describe("what a run that schedules by itself leaves to a person", () => {
  it.each([
    ["instagram", "hi", false, null],
    ["facebook", "hi", true, "reconnect"],
    ["tiktok", "hi", false, "tiktok-choices"],
    ["x", "hi", true, "reconnect"],
    ["x", "a".repeat(281), false, "text-too-long"],
    ["youtube", "  ", false, "no-title"],
    ["youtube", "Title\nmore", false, null],
    ["linkedin", "hi", false, null],
    ["linkedin", "{Write caption}", false, "step-name"],
  ] as const)("%s", (platform, text, reconnect, reason) => {
    expect(draftReason(platform, text, reconnect)).toBe(reason)
  })
  it("titles a YouTube video with the text's first line", () => {
    expect(calendarPayload("youtube", "Title\nmore")).toMatchObject({ title: "Title", caption: "Title\nmore", aiGenerated: true })
  })
})

describe("choices kept from a publishing step", () => {
  it("a private upload stays private, and every other choice wins over the calendar's own", () => {
    expect(calendarPayload("youtube", "Text", { title: "Mine", privacy: "private", madeForKids: true })).toEqual({
      caption: "Text", title: "Mine", privacy: "private", madeForKids: true, aiGenerated: true,
    })
    expect(calendarPayload("instagram", "Text")).toEqual({ caption: "Text", aiGenerated: true })
    expect(calendarPayload("facebook", "Text", { aiGenerated: false })).toEqual({ caption: "Text", aiGenerated: false })
    expect(calendarPayload("linkedin", "Text")).toEqual({ caption: "Text" })
    expect(calendarPayload("x", "Text", { aiGenerated: false })).toEqual({ caption: "Text", aiGenerated: false })
  })
  it("a first comment, who can reply and a link card go only where they exist", () => {
    const settings = { replySettings: "following", linkUrl: "https://a.test", firstComment: "more", firstCommentDelayMinutes: 5 } as const
    expect(calendarPayload("x", "Text", settings)).toEqual({ caption: "Text", aiGenerated: true, replySettings: "following", firstComment: "more", firstCommentDelayMinutes: 5 })
    expect(calendarPayload("linkedin", "Text", settings)).toEqual({ caption: "Text", linkUrl: "https://a.test", firstComment: "more", firstCommentDelayMinutes: 5 })
    for (const platform of ["youtube", "instagram", "facebook", "tiktok"]) {
      for (const key of Object.keys(settings)) expect(calendarPayload(platform, "Text", settings)).not.toHaveProperty(key)
    }
    expect(draftReason("x", "hi", false, { firstComment: "{Write link}" })).toBe("step-name")
  })
  it("its title is enough for YouTube", () => {
    expect(draftReason("youtube", "", false, { title: "Mine" })).toBeNull()
  })
})

describe("when a post may go out", () => {
  // Sunday, 2026-12-27, 12:00 in Bogota (UTC-5).
  const now = Date.parse("2026-12-27T17:00:00Z")
  const bogota = { zone: "America/Bogota", now }

  it("the usual hours ahead, on the owner's own clock", () => {
    const sundays = [{ days: [0], time: "19:30" }]
    expect(slotsAhead(sundays, bogota).slice(0, 2)).toEqual(["2026-12-28T00:30:00.000Z", "2027-01-04T00:30:00.000Z"])
    expect(slotsAhead(sundays, { ...bogota, zone: "Asia/Jerusalem" })[0]).toBe("2026-12-27T17:30:00.000Z")
  })
  it("leaves out an hour that passed", () => {
    expect(slotsAhead([{ days: [0], time: "09:00" }], bogota)[0]).toBe("2027-01-03T14:00:00.000Z")
  })
  it("is 18:00 every day when no hours were chosen", () => {
    expect(slotsAhead(null, bogota)[0]).toBe("2026-12-27T23:00:00.000Z")
    expect(slotsAhead([], bogota)[1]).toBe("2026-12-28T23:00:00.000Z")
  })
  it("a day later is always a later day than the usual hour", () => {
    expect(calendarMoments("nextDay", false, null, bogota)![0]).toBe("2026-12-28T23:00:00.000Z")
    expect(calendarMoments("nextDay", false, [{ days: [0], time: "09:00" }], bogota)![0]).toBe("2027-01-10T14:00:00.000Z")
  })
  it("as soon as ready has a date only once scheduled", () => {
    expect(calendarMoments("now", false, null, bogota)).toBeNull()
    expect(calendarMoments("now", true, null, bogota)![0]).toBe("2026-12-27T17:01:00.000Z")
  })
  it("keeps the wall clock across a change of the clocks", () => {
    // New York moves to summer time on 2027-03-14.
    expect(slotsAhead(null, { zone: "America/New_York", now: Date.parse("2027-03-13T23:30:00Z") })[0]).toBe("2027-03-14T22:00:00.000Z")
  })
  it.each([
    ["America/New_York", "2027-03-14T05:00:00Z", "2027-03-14T07:30:00.000Z"],
    ["Europe/Berlin", "2027-03-28T00:00:00Z", "2027-03-28T01:30:00.000Z"],
  ])("an hour the clocks skip lands after it (%s)", (zone, from, expected) => {
    expect(slotsAhead([{ days: [0], time: "02:30" }], { zone, now: Date.parse(from) })[0]).toBe(expected)
  })
  it("reads an unknown time zone as UTC", () => {
    expect(validTimeZone("Mars/Base")).toBe("UTC")
    expect(validTimeZone(undefined)).toBe("UTC")
  })
})
