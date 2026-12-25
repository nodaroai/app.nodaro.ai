/**
 * The TikTok posting screen follows TikTok's rules for apps that post: the
 * account is named, nothing is chosen for the person, what the account switched
 * off cannot be turned on, and private branded content is impossible.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { SocialPostData } from "@/types/nodes"

const getInfo = vi.hoisted(() => vi.fn())
vi.mock("@/lib/api", () => ({ getTiktokCreatorInfo: getInfo }))

import { TiktokPostSettingsFields } from "../tiktok-post-settings"

const CREATOR = {
  nickname: "The Maker",
  username: "maker",
  privacyOptions: ["public", "friends", "private"],
  commentDisabled: false,
  duetDisabled: true,
  stitchDisabled: false,
  maxVideoDurationSec: 180,
}

const post = (over: Partial<SocialPostData> = {}): SocialPostData => ({
  label: "TikTok Post", platform: "tiktok", action: "post-video", caption: "", fieldMappings: {}, connectionId: "c1", ...over,
})

function show(over: Partial<SocialPostData> = {}) {
  const onUpdate = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TiktokPostSettingsFields data={post(over)} onUpdate={onUpdate} />
    </QueryClientProvider>,
  )
  return onUpdate
}

beforeEach(() => getInfo.mockReset().mockResolvedValue(CREATOR))

describe("TiktokPostSettingsFields", () => {
  it("names the account and chooses nothing for the person", async () => {
    show()
    expect(await screen.findByText("Posting to The Maker")).toBeInTheDocument()
    expect(screen.getByRole("combobox")).toHaveTextContent("Choose who can see it")
    expect(screen.getByLabelText("Comment")).not.toBeChecked()
    expect(screen.getByLabelText("Stitch")).not.toBeChecked()
    expect(screen.getByRole("switch")).not.toBeChecked()
    expect(screen.getByLabelText("Label as AI-generated")).toBeChecked()
    expect(screen.getByRole("status")).toHaveTextContent("Choose who can see this TikTok post.")
  })

  it("disables what the account switched off", async () => {
    const onUpdate = show({ tiktok: { allowDuet: true } })
    const duet = await screen.findByLabelText(/^Duet/)
    expect(duet).toBeDisabled()
    expect(duet).not.toBeChecked()
    fireEvent.click(screen.getByLabelText("Comment"))
    expect(onUpdate).toHaveBeenCalledWith({ tiktok: { allowDuet: true, allowComment: true } })
  })

  it("does not show a stored visibility the account no longer offers", async () => {
    show({ tiktok: { privacy: "followers" } })
    expect(await screen.findByRole("combobox")).toHaveTextContent("Choose who can see it")
  })

  it("asks what a disclosed post promotes, and names the label it gets", async () => {
    show({ tiktok: { privacy: "public", discloseContent: true } })
    expect(await screen.findByRole("status")).toHaveTextContent("promotes yourself, a third party, or both")
  })

  it("shows the branded content terms with their links", async () => {
    show({ tiktok: { privacy: "public", discloseContent: true, brandedContent: true } })
    expect(await screen.findByText(/Paid partnership/)).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Branded Content Policy" })).toHaveAttribute("href", expect.stringContaining("bc-policy"))
    expect(screen.getByRole("link", { name: "Music Usage Confirmation" })).toBeInTheDocument()
  })

  it("cannot mark a private post as branded content", async () => {
    show({ tiktok: { privacy: "private", discloseContent: true } })
    expect(await screen.findByLabelText(/^Branded content/)).toBeDisabled()
    expect(screen.getByText("Branded content visibility cannot be set to private.")).toBeInTheDocument()
  })

  it("clears the disclosure choices when it is turned off", async () => {
    const onUpdate = show({ tiktok: { privacy: "public", discloseContent: true, yourBrand: true } })
    fireEvent.click(await screen.findByRole("switch"))
    expect(onUpdate).toHaveBeenCalledWith({ tiktok: { privacy: "public", discloseContent: false, yourBrand: false, brandedContent: false } })
  })

  it("says why the account cannot post now, and tries again on request", async () => {
    getInfo.mockRejectedValueOnce(new Error("This TikTok account reached its daily limit"))
    show()
    expect(await screen.findByRole("alert")).toHaveTextContent("daily limit")
    fireEvent.click(screen.getByRole("button"))
    expect(await screen.findByText("Posting to The Maker")).toBeInTheDocument()
  })
})
