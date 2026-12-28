import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"

const store = vi.hoisted(() => ({ state: { nodes: [] as unknown[], updateNodeData: vi.fn() } }))
vi.mock("@/hooks/use-workflow-store", () => ({ useWorkflowStore: (pick: (s: unknown) => unknown) => pick(store.state) }))

import { MoveToCalendar } from "../move-to-calendar"

const channel = { id: "yt", platform: "youtube", platform_user_id: "1", platform_username: "me", display_name: "My channel", platform_avatar_url: null, connected_at: "" }
const calendar = (data: object = {}) => ({ id: "cal", type: "social-calendar", data })

function show(data: object = {}, connection: object | undefined = channel) {
  const onUpdate = vi.fn()
  const view = render(<MoveToCalendar data={{ connectionId: "yt", caption: "Hello", ...data } as never} connection={connection as never} onUpdate={onUpdate} />)
  return { onUpdate, view }
}

beforeEach(() => { store.state = { nodes: [calendar()], updateNodeData: vi.fn() } })

describe("moving a publishing step's post to the calendar", () => {
  it("shows nothing when the flow has no calendar, or the calendar does not take the network", () => {
    store.state.nodes = []
    expect(show().view.container.innerHTML).toBe("")
    store.state.nodes = [calendar()]
    expect(show({}, { ...channel, platform: "telegram" }).view.container.innerHTML).toBe("")
  })

  it("adds the account and the text to the calendar, and silences the step", () => {
    const { onUpdate } = show()
    fireEvent.click(screen.getByText("Move to the calendar"))
    expect(store.state.updateNodeData).toHaveBeenCalledWith("cal", {
      // An upload that never said who sees it was private: it stays private.
      accounts: [{ id: "yt", name: "My channel", platform: "youtube", when: "usual", settings: { privacy: "private" } }],
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      prompt: "Hello",
    })
    expect(onUpdate).toHaveBeenCalledWith({ movedToCalendar: true, movedAccountId: "yt" })
  })

  it("keeps the calendar's own text", () => {
    store.state.nodes = [calendar({ prompt: "Already here" })]
    show()
    fireEvent.click(screen.getByText("Move to the calendar"))
    expect(store.state.updateNodeData.mock.calls[0]![1]).not.toHaveProperty("prompt")
  })

  it("keeps every choice of the upload, and leaves out a text that names a step", () => {
    show({ caption: "{Write caption}", title: "Mine", privacy: "unlisted", madeForKids: true, tags: ["a"] })
    fireEvent.click(screen.getByText("Move to the calendar"))
    const patch = store.state.updateNodeData.mock.calls[0]![1]
    expect(patch.accounts[0].settings).toEqual({ title: "Mine", privacy: "unlisted", madeForKids: true, tags: ["a"] })
    expect(patch).not.toHaveProperty("prompt")
  })

  it("takes one step's post per account: a second one would mix its privacy with the first's", () => {
    store.state.nodes = [calendar(), { id: "a", type: "youtube-upload", data: { movedToCalendar: true, movedAccountId: "yt" } }]
    show()
    expect((screen.getByText("Move to the calendar") as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText(/Another step already moved/)).toBeTruthy()
  })

  it("after moving back, says while the last run's post is still on the calendar", () => {
    const calendarPosts = { version: 1, posts: [{ accountId: "yt" }], skipped: [] }
    store.state.nodes = [calendar({ accounts: [], calendarPosts })]
    show()
    expect(screen.getByText(/still on the calendar/)).toBeTruthy()
  })

  it("moving back leaves an account another moved step counts on", () => {
    const moved = (id: string) => ({ id, type: "youtube-upload", data: { movedToCalendar: true, movedAccountId: "yt" } })
    store.state.nodes = [calendar({ accounts: [{ id: "yt" }] }), moved("a"), moved("b")]
    show({ movedToCalendar: true, movedAccountId: "yt" })
    fireEvent.click(screen.getByText("Move back"))
    expect(store.state.updateNodeData).not.toHaveBeenCalled()
  })

  it("moving back takes the account off the calendar", () => {
    store.state.nodes = [calendar({ accounts: [{ id: "yt" }, { id: "other" }] })]
    const { onUpdate } = show({ movedToCalendar: true, movedAccountId: "yt" })
    fireEvent.click(screen.getByText("Move back"))
    expect(store.state.updateNodeData).toHaveBeenCalledWith("cal", { accounts: [{ id: "other" }] })
    expect(onUpdate).toHaveBeenCalledWith({ movedToCalendar: undefined, movedAccountId: undefined })
  })

  it("a moved step can be moved back even after the calendar was deleted", () => {
    store.state.nodes = []
    const { onUpdate } = show({ movedToCalendar: true })
    fireEvent.click(screen.getByText("Move back"))
    expect(onUpdate).toHaveBeenCalledWith({ movedToCalendar: undefined, movedAccountId: undefined })
  })
})
