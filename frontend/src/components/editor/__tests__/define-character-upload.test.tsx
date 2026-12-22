// The reference picture in "Define character": its upload shows progress with
// Cancel, a failure stays with Retry (Retry sets the picture), and closing the
// dialog gives up an upload still going, so nothing lands after it is closed.
// The real hook, tracker and status run; only the network call is mocked.
import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { UploadOptions, UploadResult } from "@/lib/api"

const uploadFile = vi.hoisted(() => vi.fn<(file: File, userId?: string, options?: UploadOptions) => Promise<UploadResult>>())
vi.mock("@/lib/api", async (io) => ({ ...(await io<object>()), uploadFile }))

import { DefineCharacterModal } from "../define-character-modal"
import { useUploadTracker } from "@/lib/upload-tracker"
import { UploadNotSentError } from "@/lib/upload-limits"

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  useUploadTracker.setState({ uploads: {}, views: {} })
})

const stored = (url: string): UploadResult => ({
  url, thumbnailUrl: null, assetId: "a", category: "image", filename: "maya.png", sizeBytes: 1, mimeType: "image/png", metadata: {}, r2Key: "k",
})

async function pickPicture(): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: /reference image/i }))
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')
  expect(input).not.toBeNull()
  await act(async () => {
    fireEvent.change(input!, { target: { files: [new File([new Uint8Array(4)], "maya.png", { type: "image/png" })] } })
  })
}

describe("Define character: the reference picture's upload", () => {
  it("keeps a failure with Retry, and Retry sets the picture", async () => {
    uploadFile.mockRejectedValueOnce(new UploadNotSentError("no answer")).mockResolvedValueOnce(stored("https://r2.test/maya.png"))
    render(<DefineCharacterModal isOpen onClose={vi.fn()} onSave={vi.fn()} existingNames={[]} />)
    await pickPicture()

    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: /retry the upload of maya\.png/i })) })
    expect(document.querySelector<HTMLImageElement>('img[src*="maya"]')).not.toBeNull()
  })

  it("closing the dialog gives up an upload still going", async () => {
    let seenSignal: AbortSignal | undefined
    uploadFile.mockImplementationOnce((_file, _user, options) => {
      seenSignal = options?.signal
      // As a real upload does: it ends when it is aborted.
      return new Promise<UploadResult>((_resolve, reject) => {
        options?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))
      })
    })
    const onClose = vi.fn()
    render(<DefineCharacterModal isOpen onClose={onClose} onSave={vi.fn()} existingNames={[]} />)
    await pickPicture()
    expect(screen.getByRole("button", { name: /cancel the upload of maya\.png/i })).toBeInTheDocument()

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^close$/i })) })
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(seenSignal?.aborted).toBe(true)
    expect(useUploadTracker.getState().uploads).toEqual({})
  })
})
