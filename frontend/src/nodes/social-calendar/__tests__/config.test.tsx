import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"

const m = vi.hoisted(() => ({ connections: vi.fn() }))
vi.mock("@/lib/api", () => ({ getSocialConnections: m.connections }))

import { ConfigPanel } from "../config"

const connection = (id: string, platform: string, name: string) => ({ id, platform, platform_user_id: id, platform_username: name, display_name: name, platform_avatar_url: null, connected_at: "", created_at: "" })
const LIST = [connection("yt", "youtube", "My channel"), connection("tt", "tiktok", "My clips"), connection("tg", "telegram", "My bot")]

function panel(data: object = {}, sources: object[] = [], nodes: object[] = []) {
  const onUpdate = vi.fn()
  render(<ConfigPanel data={{ label: "Calendar", fieldMappings: {}, ...data } as never} onUpdate={onUpdate} sources={sources as never} fieldMappings={{}} onMapField={vi.fn()} nodes={nodes as never} kit={{ localizeNodeLabel: (l: string) => l } as never} nodeId="n" />)
  return onUpdate
}

beforeEach(() => { m.connections.mockReset().mockResolvedValue({ connections: LIST }) })

describe("calendar settings", () => {
  it("lists the accounts a calendar takes, and waits for approval by default", async () => {
    panel()
    expect(await screen.findByText("My channel")).toBeTruthy()
    expect(screen.getByText("My clips")).toBeTruthy()
    expect(screen.queryByText("My bot")).toBeNull()
    expect(screen.getByText("Nothing goes out before you approve it.")).toBeTruthy()
  })

  it("turning an account on keeps the others, drops one that is gone, and notes the clock", async () => {
    const onUpdate = panel({ accounts: [{ id: "tt", name: "My clips", platform: "tiktok", when: "now" }, { id: "gone", name: "Old", platform: "x", when: "usual" }] })
    fireEvent.click(await screen.findByRole("switch", { name: /My channel/ }))
    expect(onUpdate).toHaveBeenCalledWith({
      accounts: [
        { id: "tt", name: "My clips", platform: "tiktok", when: "now" },
        { id: "yt", name: "My channel", platform: "youtube", when: "usual" },
      ],
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })
  })

  it("an account of a moved step, switched off and on, keeps the step's privacy", async () => {
    const onUpdate = panel({}, [], [{ id: "a", type: "youtube-upload", position: { x: 0, y: 0 }, data: { movedToCalendar: true, movedAccountId: "yt", title: "Mine" } }])
    fireEvent.click(await screen.findByRole("switch", { name: /My channel/ }))
    expect(onUpdate.mock.calls[0]![0].accounts[0].settings).toEqual({ title: "Mine", privacy: "private" })
  })

  it("an account switched off says that its last post is still on the calendar", async () => {
    panel({ accounts: [], calendarPosts: { version: 1, posts: [{ accountId: "yt" }], skipped: [] } })
    expect(await screen.findByText(/still on the calendar/)).toBeTruthy()
  })

  it("says that TikTok waits even when the step schedules by itself", async () => {
    panel({ mode: "auto", accounts: [{ id: "tt", name: "My clips", platform: "tiktok", when: "usual" }] })
    expect(await screen.findByText(/TikTok asks you to choose/)).toBeTruthy()
  })

  it("a failed load can be tried again", async () => {
    m.connections.mockRejectedValueOnce(new Error("down"))
    panel()
    fireEvent.click(await screen.findByText("Try again"))
    expect(await screen.findByText("My channel")).toBeTruthy()
  })

  it("a wired text locks the text box", async () => {
    panel({}, [{ id: "s", type: "text-prompt", label: "Text", value: "", targetHandle: "text" }])
    expect(((await screen.findByLabelText("Post text")) as HTMLTextAreaElement).disabled).toBe(true)
  })
})
