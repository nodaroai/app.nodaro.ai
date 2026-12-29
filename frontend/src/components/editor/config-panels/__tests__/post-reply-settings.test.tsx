/** The first comment of an X or LinkedIn post, and what each of them adds beside it. */
import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import type { SocialPostData } from "@/types/nodes"
import { keptSettings } from "@/lib/moved-to-calendar"
import { PostReplySettings } from "../post-reply-settings"

const post = (over: Partial<SocialPostData> = {}): SocialPostData => ({ label: "Post", platform: "x", action: "post-tweet", caption: "", fieldMappings: {}, ...over })
function show(platform: "x" | "linkedin", over: Partial<SocialPostData> = {}) {
  const onUpdate = vi.fn()
  render(<PostReplySettings platform={platform} data={post({ platform, ...over })} onUpdate={onUpdate} />)
  return onUpdate
}

describe("PostReplySettings", () => {
  it("says what a comment costs on each network", () => {
    show("x")
    expect(screen.getByText(/X counts it as another post/)).toBeInTheDocument()
    expect(screen.getByRole("combobox")).toHaveTextContent("Everyone")
    expect(screen.queryByLabelText("Hours")).toBeNull()
  })

  it("counts the wait in hours and minutes, up to 30 days", () => {
    const onUpdate = show("linkedin", { firstComment: "more", firstCommentDelayMinutes: 90 })
    expect(screen.getByLabelText("Hours")).toHaveValue(1)
    expect(screen.getByLabelText("Minutes")).toHaveValue(30)
    fireEvent.change(screen.getByLabelText("Hours"), { target: { value: "2" } })
    expect(onUpdate).toHaveBeenLastCalledWith({ firstCommentDelayMinutes: 150 })
    fireEvent.change(screen.getByLabelText("Hours"), { target: { value: "9999" } })
    expect(onUpdate).toHaveBeenLastCalledWith({ firstCommentDelayMinutes: 43_200 })
  })

  it("offers a link card on a LinkedIn text post only", () => {
    const onUpdate = show("linkedin", { action: "post-text" })
    fireEvent.change(screen.getByLabelText("Link"), { target: { value: "https://a.test" } })
    expect(onUpdate).toHaveBeenCalledWith({ linkUrl: "https://a.test" })
  })
  it("offers no link card beside a picture", () => {
    show("linkedin", { action: "post-image" })
    expect(screen.queryByLabelText("Link")).toBeNull()
  })

  it("goes with the post that is moved to the calendar", () => {
    const said = { firstComment: "more", firstCommentDelayMinutes: 5, replySettings: "verified", linkUrl: "https://a.test" } as const
    expect(keptSettings("x", post(said))).toEqual({ firstComment: "more", firstCommentDelayMinutes: 5, replySettings: "verified" })
    expect(keptSettings("linkedin", post({ ...said, action: "post-text" }))).toEqual({ firstComment: "more", firstCommentDelayMinutes: 5, linkUrl: "https://a.test" })
    expect(keptSettings("linkedin", post({ ...said, action: "post-image" }))).not.toHaveProperty("linkUrl")
  })
})
