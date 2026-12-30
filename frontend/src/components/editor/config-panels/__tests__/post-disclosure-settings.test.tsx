/** What a YouTube upload and an X post say about themselves: labelled as AI-made until someone turns it off. */
import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import type { SocialPostData } from "@/types/nodes"

vi.mock("@/lib/api", () => ({ getTiktokCreatorInfo: vi.fn() }))

import { PostDisclosureSettings } from "../post-disclosure-settings"

function show(platform: "youtube" | "x" | "instagram" | "facebook", over: Partial<SocialPostData> = {}) {
  const onUpdate = vi.fn()
  const data: SocialPostData = { label: "Post", platform, action: "a", caption: "", fieldMappings: {}, ...over }
  render(<PostDisclosureSettings platform={platform} data={data} onUpdate={onUpdate} />)
  return onUpdate
}

describe("PostDisclosureSettings", () => {
  it.each(["youtube", "x", "instagram", "facebook"] as const)("labels a %s post as AI-made until it is turned off", (platform) => {
    const onUpdate = show(platform)
    const label = screen.getByRole("checkbox", { name: "Label as AI-generated" })
    expect(label).toBeChecked()
    fireEvent.click(label)
    expect(onUpdate).toHaveBeenCalledWith({ aiGenerated: false })
  })

  it("keeps the label off once it was turned off", () => {
    show("x", { aiGenerated: false })
    expect(screen.getByRole("checkbox", { name: "Label as AI-generated" })).not.toBeChecked()
  })

  it("asks a YouTube upload for its category and audience", () => {
    const onUpdate = show("youtube", { categoryId: "27" })
    expect(screen.getByRole("combobox")).toHaveTextContent("Education")
    fireEvent.click(screen.getByRole("checkbox", { name: "Made for kids" }))
    expect(onUpdate).toHaveBeenCalledWith({ madeForKids: true })
  })

  it("asks an X post for neither", () => {
    show("x")
    expect(screen.queryByRole("combobox")).toBeNull()
    expect(screen.queryByText("Made for kids")).toBeNull()
  })
})

describe("disclosing a paid promotion", () => {
  const box = () => screen.queryByRole("checkbox", { name: /^Paid promotion \(disclosure\)/ })

  it.each(["youtube", "x"] as const)("is off on %s until someone turns it on, and says it buys nothing", (platform) => {
    const onUpdate = show(platform)
    expect(box()).not.toBeChecked()
    expect(screen.getByText(/not an ad purchase/)).toBeInTheDocument()
    fireEvent.click(box()!)
    expect(onUpdate).toHaveBeenCalledWith({ paidPromotion: true })
  })

  it.each(["instagram", "facebook"] as const)("is not offered on %s", (platform) => {
    show(platform)
    expect(box()).toBeNull()
  })
})

describe("inviting collaborators to an Instagram post", () => {
  const field = () => screen.getByRole("textbox", { name: "Invite collaborators" })

  it("adds a username without its @, and refuses what cannot be one", () => {
    const onUpdate = show("instagram", { collaborators: ["dana"] })
    fireEvent.change(field(), { target: { value: "not a name" } })
    fireEvent.click(screen.getByRole("button", { name: "Add" }))
    expect(onUpdate).not.toHaveBeenCalled()
    expect(screen.getByText("This is not an Instagram username.")).toBeInTheDocument()
    fireEvent.change(field(), { target: { value: "@Noam" } })
    fireEvent.keyDown(field(), { key: "Enter" })
    expect(onUpdate).toHaveBeenCalledWith({ collaborators: ["dana", "noam"] })
  })

  it("takes one off, and stops asking at three", () => {
    const onUpdate = show("instagram", { collaborators: ["a", "b", "c"] })
    expect(screen.queryByRole("textbox")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Remove b" }))
    expect(onUpdate).toHaveBeenCalledWith({ collaborators: ["a", "c"] })
  })

  it("is not offered for a story, or on another network", () => {
    show("instagram", { action: "post-story" })
    show("facebook")
    expect(screen.queryByRole("textbox")).toBeNull()
  })
})
