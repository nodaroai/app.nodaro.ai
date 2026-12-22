import { describe, it, expect, vi, afterEach } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { UploadOptions, UploadResult } from "@/lib/api"
import type { ReferencePhoto } from "@/lib/reference-photo-routing"

const uploadFile = vi.hoisted(() => vi.fn<(file: File, userId?: string, options?: UploadOptions) => Promise<UploadResult>>())
vi.mock("@/lib/api", async (io) => ({ ...(await io<object>()), uploadFile }))
const toastError = vi.hoisted(() => vi.fn())
vi.mock("sonner", async (io) => {
  const actual = await io<typeof import("sonner")>()
  return { ...actual, toast: Object.assign(vi.fn(), actual.toast, { error: toastError }) }
})

import { ReferencePhotosBlock } from "../reference-photos-block"
import { PerVariantRealLifeRefsDrawer } from "../per-variant-refs-drawer"
import { useUploadTracker } from "@/lib/upload-tracker"
import { UploadNotSentError } from "@/lib/upload-limits"
import { useWorkflowStore } from "@/hooks/use-workflow-store"

/** An upload the test settles by hand. */
function pending(): { promise: Promise<UploadResult>; resolve: (r: UploadResult) => void } {
  let resolve: (r: UploadResult) => void = () => {}
  const promise = new Promise<UploadResult>((res) => { resolve = res })
  return { promise, resolve }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  useUploadTracker.setState({ uploads: {}, views: {} })
})

const stored = (url: string): UploadResult => ({
  url, thumbnailUrl: null, assetId: "a", category: "image", filename: "p.png", sizeBytes: 1, mimeType: "image/png", metadata: {}, r2Key: "k",
})

const picture = (name: string) => new File([new Uint8Array(4)], name, { type: "image/png" })

// Each slot is named by its label ("Face", "3/4 L") — never by the internal
// kind id ("frontFace"), which used to reach screen readers and alt text.
describe("ReferencePhotosBlock", () => {
  it("renders 7 named slots", () => {
    render(<ReferencePhotosBlock photos={[]} onChange={() => {}} />)
    for (const label of [
      "Face",
      "Profile L",
      "Profile R",
      "3/4 L",
      "3/4 R",
      "Body",
      "other",
    ]) {
      expect(
        screen.getByRole("button", { name: new RegExp(`^${label} slot$`, "i") }),
      ).toBeInTheDocument()
    }
    expect(screen.queryByRole("button", { name: /frontFace/ })).not.toBeInTheDocument()
  })

  it("shows the thumbnail when a slot is filled", () => {
    const photos = [{ url: "https://example.com/a.png", kind: "frontFace" as const }]
    render(<ReferencePhotosBlock photos={photos} onChange={() => {}} />)
    const img = screen.getByAltText("Face") as HTMLImageElement
    expect(img.src).toBe("https://example.com/a.png")
  })

  it("calls onChange with the photo removed when delete is clicked", async () => {
    const onChange = vi.fn()
    const photos = [{ url: "x.png", kind: "frontFace" as const }]
    render(<ReferencePhotosBlock photos={photos} onChange={onChange} />)
    await userEvent.click(screen.getByRole("button", { name: /remove face/i }))
    expect(onChange).toHaveBeenCalledWith([])
  })
})

describe("ReferencePhotosBlock: uploading", () => {
  it("keeps a failure with Retry, and Retry adds the photo to the photos as they are then", async () => {
    uploadFile.mockRejectedValueOnce(new UploadNotSentError("no answer")).mockResolvedValueOnce(stored("face.png"))
    const onChange = vi.fn<(next: ReadonlyArray<ReferencePhoto>) => void>()
    const view = render(<ReferencePhotosBlock photos={[]} onChange={onChange} />)
    await act(async () => {
      fireEvent.change(screen.getByLabelText(/upload face/i), { target: { files: [picture("face.png")] } })
    })
    const retry = await screen.findByRole("button", { name: /retry the upload of face\.png/i })
    expect(onChange).not.toHaveBeenCalled()

    // Meanwhile another photo was added.
    const body = { url: "body.png", kind: "frontBody" as const }
    view.rerender(<ReferencePhotosBlock photos={[body]} onChange={onChange} />)
    await act(async () => { fireEvent.click(retry) })
    expect(onChange).toHaveBeenLastCalledWith([body, { url: "face.png", kind: "frontFace" }])
  })

  it("adds nothing once another workflow is open", async () => {
    const upload = pending()
    uploadFile.mockReturnValueOnce(upload.promise)
    const onChange = vi.fn()
    render(<ReferencePhotosBlock photos={[]} onChange={onChange} />)
    await act(async () => {
      fireEvent.change(screen.getByLabelText(/upload face/i), { target: { files: [picture("face.png")] } })
    })
    act(() => useWorkflowStore.getState().clearWorkflow())
    await act(async () => { upload.resolve(stored("face.png")) })
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe("PerVariantRealLifeRefsDrawer: uploading", () => {
  it("keeps a failure with Retry, and Retry adds the photo to that variant's photos as they are then", async () => {
    uploadFile.mockRejectedValueOnce(new UploadNotSentError("no answer")).mockResolvedValueOnce(stored("run.png"))
    const onChange = vi.fn<(next: Record<string, ReadonlyArray<string>>) => void>()
    const props = { open: true, onClose: () => {}, title: "Motions", variants: ["Run", "Jump"], onChange }
    const view = render(<PerVariantRealLifeRefsDrawer {...props} refsByVariant={{}} />)
    fireEvent.click(screen.getByRole("button", { name: /run/i }))
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')
    await act(async () => { fireEvent.change(input!, { target: { files: [picture("run.png")] } }) })
    const retry = await screen.findByRole("button", { name: /retry the upload of run\.png/i })

    // Meanwhile another variant got a photo.
    view.rerender(<PerVariantRealLifeRefsDrawer {...props} refsByVariant={{ jump: ["jump.png"] }} />)
    await act(async () => { fireEvent.click(retry) })
    expect(onChange).toHaveBeenLastCalledWith({ jump: ["jump.png"], run: ["run.png"] })
  })

  it("adds nothing once another workflow is open", async () => {
    const upload = pending()
    uploadFile.mockReturnValueOnce(upload.promise)
    const onChange = vi.fn()
    render(<PerVariantRealLifeRefsDrawer open onClose={() => {}} title="Motions" variants={["Run"]} refsByVariant={{}} onChange={onChange} />)
    fireEvent.click(screen.getByRole("button", { name: /run/i }))
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')
    await act(async () => { fireEvent.change(input!, { target: { files: [picture("run.png")] } }) })
    act(() => useWorkflowStore.getState().clearWorkflow())
    await act(async () => { upload.resolve(stored("run.png")) })
    expect(onChange).not.toHaveBeenCalled()
  })

  it("tells the person when a photo lands after its variant filled up, and adds nothing", async () => {
    const upload = pending()
    uploadFile.mockReturnValueOnce(upload.promise)
    const onChange = vi.fn()
    const props = { open: true, onClose: () => {}, title: "Motions", variants: ["Run"], onChange }
    const view = render(<PerVariantRealLifeRefsDrawer {...props} refsByVariant={{ run: ["1", "2", "3", "4"] }} />)
    fireEvent.click(screen.getByRole("button", { name: /run/i }))
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')
    await act(async () => { fireEvent.change(input!, { target: { files: [picture("late.png")] } }) })
    view.rerender(<PerVariantRealLifeRefsDrawer {...props} refsByVariant={{ run: ["1", "2", "3", "4", "5"] }} />)
    toastError.mockClear()
    await act(async () => { upload.resolve(stored("late.png")) })
    expect(onChange).not.toHaveBeenCalled()
    expect(toastError).toHaveBeenCalledWith("late.png was not added: this variant already has 5 photos. Remove one, then add it again.")
  })
})

