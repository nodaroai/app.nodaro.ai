import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import type { HeldFiles } from "@/ee/lib/content-check-api"

const h = vi.hoisted(() => ({ release: vi.fn(), manifest: vi.fn(), blob: vi.fn(), review: vi.fn() }))

vi.mock("@/lib/edition", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/edition")>()),
  hasAdmin: () => true,
}))
vi.mock("@/ee/lib/content-check-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ee/lib/content-check-api")>()),
  fetchHeldFiles: h.manifest,
  releaseHeldVideo: h.release,
  fetchHeldFileBlob: h.blob,
}))
vi.mock("@/ee/lib/review-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ee/lib/review-api")>()),
  fetchHeldOutputBlob: h.review,
}))

import { ContentCheckApiError } from "@/ee/lib/content-check-api"
import { HeldFilesButton } from "../held-files-dialog"

const CHECK = "00000000-0000-4000-8000-0000000000c1"

function manifest(overrides: Partial<HeldFiles> = {}): HeldFiles {
  return {
    state: "held",
    heldUntil: "2026-12-17T10:00:00.000Z",
    purgedAt: null,
    count: 3,
    heldCount: 2,
    files: [
      { index: 0, kind: "video", sizeBytes: 2_500_000, held: true, from: "output" },
      { index: 1, kind: "image", sizeBytes: 2048, held: true, from: "stored" },
      { index: 2, kind: "image", sizeBytes: null, held: false, from: "output" },
    ],
    ...overrides,
  }
}

function renderButton(flaggedAtSec?: number) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <HeldFilesButton checkId={CHECK} flaggedAtSec={flaggedAtSec} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

let revokeObjectURL: ReturnType<typeof vi.fn>

beforeEach(() => {
  h.manifest.mockReset().mockResolvedValue(manifest())
  h.blob.mockReset().mockResolvedValue(new Blob(["bytes"]))
  h.review.mockReset()
  revokeObjectURL = vi.fn()
  Object.defineProperty(URL, "createObjectURL", { value: vi.fn(() => "blob:held-file"), writable: true, configurable: true })
  Object.defineProperty(URL, "revokeObjectURL", { value: revokeObjectURL, writable: true, configurable: true })
})
afterEach(cleanup)

describe("Held files on a blocked result", () => {
  it("asks for nothing until it is opened", () => {
    renderButton()
    expect(screen.getByRole("button", { name: "Held files" })).toBeInTheDocument()
    expect(h.manifest).not.toHaveBeenCalled()
  })

  it("shows a picture inline through the check's own route, with the expiry; a video is never fetched until asked; a file that could not be held says so", async () => {
    renderButton()
    fireEvent.click(screen.getByRole("button", { name: "Held files" }))
    const dialog = await screen.findByRole("dialog")
    await within(dialog).findByText(/Held until .*then deleted\. 2 of 3 files held\./)
    expect(h.manifest).toHaveBeenCalledWith(CHECK)
    // Only the picture is fetched on its own.
    await waitFor(() => expect(h.blob).toHaveBeenCalledTimes(1))
    expect(h.blob.mock.calls).toEqual([[CHECK, 1]])
    // Never a held job's review route.
    expect(h.review).not.toHaveBeenCalled()
    const media = await within(dialog).findAllByTestId("review-media")
    expect(media.map((m) => m.tagName)).toEqual(["IMG"])
    expect(media[0]!.getAttribute("src")).toBe("blob:held-file")
    expect(within(dialog).getByText("Video 1 · 2.4 MB")).toBeInTheDocument()
    expect(within(dialog).getByText("Picture 2 · 2 KB · kept beside the result")).toBeInTheDocument()
    expect(within(dialog).getByText(/Not held: this file could not be copied/)).toBeInTheDocument()
  })

  it("offers one-click release only on eligible holds and shows the result", async () => {
    h.manifest.mockResolvedValue(manifest({ release: "ready" }))
    h.release.mockResolvedValue({ jobId: "job" })
    renderButton()
    fireEvent.click(screen.getByRole("button", { name: "Held files" }))
    fireEvent.click(await screen.findByRole("button", { name: "Release video" }))
    await screen.findByText(/Released to the owner/)
    expect(h.release.mock.calls).toEqual([[CHECK]])
    expect(screen.queryByRole("button", { name: "Release video" })).toBeNull()
  })

  it("plays only on request, seeks to the deciding frame and revokes the object URL", async () => {
    const view = renderButton(21.89)
    fireEvent.click(screen.getByRole("button", { name: "Held files" }))
    fireEvent.click(await screen.findByRole("button", { name: /Preview flagged frame · 21.89s/ }))
    const jump = await screen.findByRole("button", { name: /Jump to flagged frame/ })
    const video = document.querySelector("video")!
    expect(video.controls).toBe(true)
    expect(h.blob).toHaveBeenCalledWith(CHECK, 0)
    Object.defineProperty(video, "duration", { value: 25 })
    vi.spyOn(video, "pause").mockImplementation(() => {})
    fireEvent.loadedMetadata(video)
    expect(video.currentTime).toBe(21.89)
    video.currentTime = 2
    fireEvent.click(jump)
    expect(video.currentTime).toBe(21.89)
    view.unmount()
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:held-file")
  })

  it("a video, or a picture too large to show, is fetched only when its Download is pressed", async () => {
    h.manifest.mockResolvedValue(manifest({ files: [
      { index: 0, kind: "video", sizeBytes: 2_500_000, held: true, from: "output" },
      { index: 1, kind: "image", sizeBytes: 40 * 1024 * 1024, held: true, from: "output" },
    ], count: 2, heldCount: 2 }))
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
    renderButton()
    fireEvent.click(screen.getByRole("button", { name: "Held files" }))
    const dialog = await screen.findByRole("dialog")
    const downloads = await within(dialog).findAllByRole("button", { name: "Download" })
    expect(downloads).toHaveLength(2)
    expect(h.blob).not.toHaveBeenCalled()
    expect(within(dialog).queryByTestId("review-media")).toBeNull()
    fireEvent.click(downloads[0]!)
    await waitFor(() => expect(h.blob).toHaveBeenCalledWith(CHECK, 0))
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1))
    click.mockRestore()
  })

  it("drops an inline picture from the tab when it is closed", async () => {
    renderButton()
    fireEvent.click(screen.getByRole("button", { name: "Held files" }))
    const dialog = await screen.findByRole("dialog")
    await within(dialog).findAllByTestId("review-media")
    fireEvent.keyDown(dialog, { key: "Escape" })
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith("blob:held-file"))
  })

  it.each([
    ["nothing held", () => h.manifest.mockResolvedValue(manifest({ state: "none", heldUntil: null, count: 0, heldCount: 0, files: [] })), "No files are held for this check."],
    ["no record here", () => h.manifest.mockRejectedValue(new ContentCheckApiError("not_found", "No held files.", 404)), "No files are held for this check."],
    ["still being held", () => h.manifest.mockResolvedValue(manifest({ state: "pending" })), "These files are still being held. Try again in a few minutes."],
    ["deleted", () => h.manifest.mockResolvedValue(manifest({ state: "purged", purgedAt: "2026-12-17T10:05:00.000Z" })), /These files were deleted on /],
  ] as const)("%s: says so and shows no file", async (_name, arrange, said) => {
    arrange()
    renderButton()
    fireEvent.click(screen.getByRole("button", { name: "Held files" }))
    const dialog = await screen.findByRole("dialog")
    await within(dialog).findByText(said)
    expect(h.blob).not.toHaveBeenCalled()
    expect(within(dialog).queryByTestId("review-media")).toBeNull()
  })
})
