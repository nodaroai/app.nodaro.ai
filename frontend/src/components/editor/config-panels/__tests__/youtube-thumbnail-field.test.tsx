import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, expect, it, vi } from "vitest"
import type { SocialPostData } from "@/types/nodes"

const upload = vi.hoisted(() => vi.fn())
vi.mock("@/hooks/use-file-upload", () => ({
  useFileUpload: () => ({ upload, uploadId: "u", isUploading: false, storageExceeded: { exceeded: false }, clearStorageExceeded: vi.fn() }),
}))
vi.mock("@/components/upload/upload-status", () => ({ UploadStatus: () => null }))

import { keptSettings } from "@/lib/moved-to-calendar"
import { YoutubeThumbnailField } from "../youtube-thumbnail-field"

const picture = "https://media.example.com/t.png"
beforeEach(() => {
  upload.mockReset().mockResolvedValue({ url: picture })
})

it("uploads the chosen picture, and says when it could not", async () => {
  const onChange = vi.fn()
  render(<YoutubeThumbnailField value={undefined} onChange={onChange} />)
  const input = screen.getByLabelText("Thumbnail")
  const files = [new File(["x"], "t.png", { type: "image/png" })]
  fireEvent.change(input, { target: { files } })
  await waitFor(() => expect(onChange).toHaveBeenCalledWith(picture))
  upload.mockRejectedValue(new Error("no"))
  fireEvent.change(input, { target: { files } })
  expect(await screen.findByRole("alert")).toBeInTheDocument()
})

it("takes the picture off", () => {
  const onChange = vi.fn()
  render(<YoutubeThumbnailField value={picture} onChange={onChange} />)
  fireEvent.click(screen.getByRole("button", { name: "Remove" }))
  expect(onChange).toHaveBeenCalledWith(undefined)
})

it("goes to the calendar with a moved step, except a Short's", () => {
  const data = (action: string) => ({ label: "Post", platform: "youtube", action, caption: "", fieldMappings: {}, youtubeThumbnailUrl: picture }) as SocialPostData
  expect(keptSettings("youtube", data("upload-video"))).toMatchObject({ thumbnailUrl: picture })
  expect(keptSettings("youtube", data("upload-short"))).not.toHaveProperty("thumbnailUrl")
})
