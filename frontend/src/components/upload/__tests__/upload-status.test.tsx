import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { UploadStatus } from "../upload-status"
import { useUploadTracker, type TrackedUpload } from "@/lib/upload-tracker"
import { useLocaleStore } from "@/lib/locale-store"

const file = new File([new Uint8Array(10)], "clip.mp4", { type: "video/mp4" })

function put(upload: TrackedUpload) {
  act(() => useUploadTracker.setState((s) => ({ uploads: { ...s.uploads, a: upload } })))
}

beforeEach(() => {
  useLocaleStore.setState({ locale: "en" })
})

afterEach(() => {
  useUploadTracker.setState({ uploads: {}, views: {} })
})

describe("UploadStatus", () => {
  it("renders nothing without an upload, and counts itself as showing the id while mounted", () => {
    const { container, unmount } = render(<UploadStatus uploadId="a" />)
    expect(container).toBeEmptyDOMElement()
    expect(useUploadTracker.getState().views.a).toBe(1)
    unmount()
    expect(useUploadTracker.getState().views.a).toBeUndefined()
  })

  it("while uploading: a labelled progress bar with the percent, and a Cancel button the keyboard reaches", async () => {
    const cancel = vi.fn()
    render(<UploadStatus uploadId="a" />)
    put({ phase: "uploading", fileName: "clip.mp4", loaded: 42, total: 100, cancel, returnFocus: null })

    const bar = screen.getByRole("progressbar", { name: "Uploading clip.mp4" })
    expect(bar.tagName).toBe("PROGRESS")
    expect(bar).toHaveAttribute("value", "42")
    expect(bar).toHaveAttribute("max", "100")
    expect(screen.getByText("42%")).toBeInTheDocument()

    const user = userEvent.setup()
    await user.tab()
    expect(screen.getByRole("button", { name: "Cancel the upload of clip.mp4" })).toHaveFocus()
    await user.keyboard("{Enter}")
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it("once failed: the reason is announced, with Retry and dismiss, by keyboard", async () => {
    const retry = vi.fn()
    const dismiss = vi.fn()
    render(<UploadStatus uploadId="a" />)
    put({ phase: "failed", fileName: "clip.mp4", reason: "The upload of clip.mp4 was interrupted.", resumable: false, file, retry, dismiss, abandon: vi.fn(), hidden: vi.fn(), returnFocus: null })

    expect(screen.getByRole("alert")).toHaveTextContent("The upload of clip.mp4 was interrupted.")
    expect(screen.queryByText(/choose the same file again/)).toBeNull()
    const user = userEvent.setup()
    await user.tab()
    expect(screen.getByRole("button", { name: "Dismiss the failed upload of clip.mp4" })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole("button", { name: "Retry the upload of clip.mp4" })).toHaveFocus()
    await user.keyboard(" ")
    expect(retry).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole("button", { name: "Dismiss the failed upload of clip.mp4" }))
    expect(dismiss).toHaveBeenCalledTimes(1)
  })

  it("a large upload that can continue says to choose the same file again after a reload", () => {
    render(<UploadStatus uploadId="a" />)
    put({ phase: "failed", fileName: "clip.mp4", reason: "x", resumable: true, file, retry: vi.fn(), dismiss: vi.fn(), abandon: vi.fn(), hidden: vi.fn(), returnFocus: null })
    expect(screen.getByText("If this page is reloaded, choose the same file again: a large upload continues where it stopped.")).toBeInTheDocument()
  })

  it("in Hebrew, right to left: its own words, and no physical left/right in its layout", () => {
    useLocaleStore.setState({ locale: "he" })
    const { container } = render(
      <div dir="rtl">
        <UploadStatus uploadId="a" />
      </div>,
    )
    put({ phase: "uploading", fileName: "clip.mp4", loaded: 1, total: 2, cancel: vi.fn(), returnFocus: null })
    expect(screen.getByRole("progressbar", { name: "העלאה של הקובץ \"clip.mp4\"" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "ביטול ההעלאה של \"clip.mp4\"" })).toBeInTheDocument()
    put({ phase: "failed", fileName: "clip.mp4", reason: "x", resumable: true, file, retry: vi.fn(), dismiss: vi.fn(), abandon: vi.fn(), hidden: vi.fn(), returnFocus: null })
    expect(screen.getByRole("button", { name: "ניסיון חוזר להעלאה של \"clip.mp4\"" })).toBeInTheDocument()
    expect(screen.getByText(/בחרו שוב את אותו הקובץ/)).toBeInTheDocument()
    const classes = [...container.querySelectorAll("[class]")].map((el) => el.getAttribute("class")).join(" ")
    expect(classes).not.toMatch(/(^|\s)(ml|mr|pl|pr|left|right)-|text-(left|right)\b/)
  })

  describe("focus", () => {
    const uploading = (returnFocus: HTMLElement | null): TrackedUpload =>
      ({ phase: "uploading", fileName: "clip.mp4", loaded: 1, total: 2, cancel: vi.fn(), returnFocus })
    const failed = (returnFocus: HTMLElement | null, retry = vi.fn()): TrackedUpload =>
      ({ phase: "failed", fileName: "clip.mp4", reason: "x", resumable: false, file, retry, dismiss: vi.fn(), abandon: vi.fn(), hidden: vi.fn(), returnFocus })

    it("after Retry, moves to the Cancel of the new try", async () => {
      render(<UploadStatus uploadId="a" />)
      const retry = vi.fn(() => put(uploading(null)))
      put(failed(null, retry))
      await userEvent.setup().click(screen.getByRole("button", { name: "Retry the upload of clip.mp4" }))
      expect(screen.getByRole("button", { name: "Cancel the upload of clip.mp4" })).toHaveFocus()
    })

    it("after Cancel, goes back to the control that started the upload", async () => {
      render(
        <div>
          <button type="button">Choose a file</button>
          <UploadStatus uploadId="a" />
        </div>,
      )
      const picker = screen.getByRole("button", { name: "Choose a file" })
      put(uploading(picker))
      await userEvent.setup().click(screen.getByRole("button", { name: "Cancel the upload of clip.mp4" }))
      expect(picker).toHaveFocus()
    })

    it("after dismiss, when the upload was started from a hidden file input, goes to the nearest control instead of the page", async () => {
      render(
        <div>
          <input type="file" className="hidden" data-testid="input" />
          <button type="button">Upload</button>
          <UploadStatus uploadId="a" />
        </div>,
      )
      put(failed(screen.getByTestId("input")))
      await userEvent.setup().click(screen.getByRole("button", { name: "Dismiss the failed upload of clip.mp4" }))
      expect(screen.getByRole("button", { name: "Upload" })).toHaveFocus()
      expect(document.activeElement).not.toBe(document.body)
    })
  })
})
