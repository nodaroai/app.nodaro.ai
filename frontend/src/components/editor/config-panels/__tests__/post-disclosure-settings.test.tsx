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
