import { describe, expect, it } from "vitest"
import { movedToCalendar, socialCalendarRunInputs } from "@nodaro/render-rules"

const row = (url: string, id = url) => ({ id, url, kind: "video" as const })
const data = { accounts: [{ id: "a", when: "usual", name: "A" }], prompt: "own" }

describe("socialCalendarRunInputs", () => {
  it("sends the account's choices only, and wired text over the node's own", () => {
    const run = socialCalendarRunInputs({ videos: [row("https://m.test/1.mp4")] }, data, { wiredText: "wired" })
    expect(run).toEqual({ body: { mode: "wait", accounts: [{ id: "a", when: "usual" }], videos: ["https://m.test/1.mp4"], text: "wired" } })
  })

  it("waits for the person unless told outright to schedule", () => {
    const mode = (value: unknown) => (socialCalendarRunInputs(undefined, { ...data, mode: value }) as { body: { mode: string } }).body.mode
    expect([mode("auto"), mode("wait"), mode(undefined), mode("AUTO")]).toEqual(["auto", "wait", "wait", "wait"])
  })

  it.each([
    ["no-account", undefined, { prompt: "x" }],
    ["no-media", undefined, { accounts: data.accounts }],
    ["no-media", { videos: [] }, data],
    ["no-media", { image: "" }, data],
    ["joined-videos", { videos: [row("https://m.test/1.mp4\nhttps://m.test/2.mp4")] }, data],
    ["too-many-videos", { videos: Array.from({ length: 11 }, (_, i) => row(`https://m.test/${i}.mp4`)) }, data],
  ])("%s", (problem, inputs, nodeData) => {
    expect(socialCalendarRunInputs(inputs as never, nodeData)).toEqual({ problem })
  })
})

describe("movedToCalendar", () => {
  it("reads only a publishing step that was moved", () => {
    expect(movedToCalendar({ type: "x-post", data: { movedToCalendar: true } })).toBe(true)
    expect(movedToCalendar({ type: "x-post", data: {} })).toBe(false)
    expect(movedToCalendar({ type: "telegram-post", data: { movedToCalendar: true } })).toBe(false)
  })
})
