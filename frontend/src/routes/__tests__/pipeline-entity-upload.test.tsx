// A film pipeline's cast card: the picture uploaded for an entity shows its
// progress with Cancel, a failure stays with Retry, and Retry hands the card
// the picture. The real hook, tracker and status run; only the network call
// is mocked.
import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { UploadOptions, UploadResult } from "@/lib/api"

const uploadFile = vi.hoisted(() => vi.fn<(file: File, userId?: string, options?: UploadOptions) => Promise<UploadResult>>())
vi.mock("@/lib/api", async (io) => ({ ...(await io<object>()), uploadFile }))

import { EntityDescGate, type EntityCard } from "../pipeline-page"
import { useUploadTracker } from "@/lib/upload-tracker"
import { UploadNotSentError } from "@/lib/upload-limits"

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  useUploadTracker.setState({ uploads: {}, views: {} })
})

const CARD: EntityCard = { entityId: "e1", entityType: "character", entityKey: "maya", status: "pending_description", variants: [] }

describe("Pipeline cast card: the entity picture's upload", () => {
  it("keeps a failure with Retry (nothing handed over yet), and Retry hands the card the picture", async () => {
    uploadFile.mockRejectedValueOnce(new UploadNotSentError("no answer")).mockResolvedValueOnce({
      url: "https://r2.test/maya.png", thumbnailUrl: null, assetId: "a", category: "image", filename: "maya.png", sizeBytes: 4, mimeType: "image/png", metadata: {}, r2Key: "k",
    })
    const onUpload = vi.fn()
    render(<EntityDescGate card={CARD} acting={false} onGenerate={vi.fn()} onSkip={vi.fn()} onUpload={onUpload} onReuse={vi.fn()} />)
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')
    const file = new File([new Uint8Array(4)], "maya.png", { type: "image/png" })
    await act(async () => { fireEvent.change(input!, { target: { files: [file] } }) })

    const retry = await screen.findByRole("button", { name: /retry the upload of maya\.png/i })
    expect(onUpload).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(retry) })
    expect(onUpload).toHaveBeenCalledWith("e1", "https://r2.test/maya.png", file)
  })

  it.each(["Generate", "Skip"] as const)("%s while a failure waits drops it quietly: no error, nothing handed over later", async (label) => {
    uploadFile.mockRejectedValueOnce(new UploadNotSentError("no answer"))
    const onUpload = vi.fn()
    const onGenerate = vi.fn()
    const onSkip = vi.fn()
    const view = render(<EntityDescGate card={CARD} acting={false} onGenerate={onGenerate} onSkip={onSkip} onUpload={onUpload} onReuse={vi.fn()} />)
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')
    await act(async () => { fireEvent.change(input!, { target: { files: [new File([new Uint8Array(4)], "maya.png", { type: "image/png" })] } }) })
    await screen.findByRole("button", { name: /retry the upload of maya\.png/i })
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${label}$`, "i") })) })
    expect(useUploadTracker.getState().uploads).toEqual({})
    expect(screen.queryByText(/could not be sent/i)).toBeNull()
    view.unmount()
    expect(onUpload).not.toHaveBeenCalled()
    expect(label === "Generate" ? onGenerate : onSkip).toHaveBeenCalledTimes(1)
  })
})

