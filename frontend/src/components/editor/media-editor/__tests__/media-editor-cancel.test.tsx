import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"
import { useMediaEditor } from "../use-media-editor"
import { DEFAULT_EDITOR_STATE } from "../utils"

// Cancel in the media editor works from the moment Upload is pressed: it
// stops the step running then (the crop or conversion, the upload, the
// server's processing), nothing after it starts, and nothing is reported as
// a failure.

const h = vi.hoisted(() => ({
  upload: vi.fn(),
  processMedia: vi.fn(),
  crop: vi.fn(),
  toastError: vi.fn(),
}))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  processMedia: (params: unknown, signal?: AbortSignal) => h.processMedia(params, signal),
  planUpload: () => Promise.resolve({ route: "direct", checked: true }),
}))
vi.mock("sonner", () => ({ toast: { error: h.toastError } }))
vi.mock("@/hooks/use-file-upload", () => ({
  useFileUpload: () => ({ upload: h.upload, uploadId: "media-editor-upload" }),
}))
vi.mock("../utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  cropImageCanvas: (...args: unknown[]) => h.crop(...args),
}))

/** A call that waits until its signal is aborted, then rejects with the signal's reason. */
function untilAborted(signal: AbortSignal | undefined): Promise<never> {
  return new Promise((_, reject) => {
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true })
  })
}

/** jsdom has no media pipeline: media and images report their size at once. */
function stubMedia() {
  const realCreate = document.createElement.bind(document)
  const spy = vi.spyOn(document, "createElement").mockImplementation(((tag: string, ...rest: unknown[]) => {
    const el = realCreate(tag, ...(rest as []))
    if (tag === "audio" || tag === "video") {
      const media = el as HTMLMediaElement
      Object.defineProperty(media, "duration", { configurable: true, get: () => 10 })
      Object.defineProperty(media, "videoWidth", { configurable: true, get: () => 640 })
      Object.defineProperty(media, "videoHeight", { configurable: true, get: () => 360 })
      Object.defineProperty(media, "src", {
        configurable: true,
        set() {
          setTimeout(() => media.onloadedmetadata?.(new Event("loadedmetadata")), 0)
        },
        get: () => "",
      })
    }
    return el
  }) as typeof document.createElement)
  const RealImage = globalThis.Image
  class FakeImage {
    naturalWidth = 800
    naturalHeight = 600
    width = 800
    height = 600
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    set src(_v: string) {
      setTimeout(() => this.onload?.(), 0)
    }
  }
  vi.stubGlobal("Image", FakeImage)
  return () => {
    spy.mockRestore()
    vi.stubGlobal("Image", RealImage)
  }
}

let restore: (() => void) | undefined
beforeEach(() => {
  h.upload.mockReset()
  h.processMedia.mockReset()
  h.crop.mockReset()
  h.toastError.mockReset()
  restore = stubMedia()
})
afterEach(() => {
  restore?.()
  vi.unstubAllGlobals()
})

describe("media editor Cancel", () => {
  it("stops the automatic conversion of a file the browser cannot play, and says nothing", async () => {
    h.upload.mockResolvedValue({ url: "https://cdn/f.mov" })
    h.processMedia.mockImplementation((_p: unknown, signal?: AbortSignal) => untilAborted(signal))
    const onCancel = vi.fn()
    const { result } = renderHook(() => useMediaEditor({ onComplete: vi.fn(), onCancel }))

    let opened: Promise<void> = Promise.resolve()
    act(() => {
      opened = result.current.openEditor([new File(["x"], "clip.mov", { type: "video/quicktime" })])
    })
    await vi.waitFor(() => expect(h.processMedia).toHaveBeenCalledTimes(1))
    const signal = h.processMedia.mock.calls[0]![1] as AbortSignal
    expect(signal.aborted).toBe(false)

    await act(async () => {
      result.current.handleCancel()
      await opened
    })
    expect(signal.aborted).toBe(true)
    expect(h.toastError).not.toHaveBeenCalled()
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(result.current.isOpen).toBe(false)
    expect(result.current.isConverting).toBe(false)
  })

  it("stops an image's crop before its upload: nothing is uploaded", async () => {
    let finishCrop: (blob: Blob) => void = () => undefined
    h.crop.mockImplementation(() => new Promise<Blob>((resolve) => (finishCrop = resolve)))
    const onComplete = vi.fn()
    const { result } = renderHook(() => useMediaEditor({ onComplete }))
    await act(async () => {
      await result.current.openEditor([new File(["x"], "photo.png", { type: "image/png" })])
    })
    act(() => {
      result.current.setEditorState({ ...DEFAULT_EDITOR_STATE, displayWidth: 400, displayHeight: 300, crop: { x: 10, y: 10, width: 200, height: 150, zoom: 1, panX: 0, panY: 0 } })
    })

    let uploading: Promise<void> = Promise.resolve()
    act(() => {
      uploading = result.current.handleUploadCurrent()
    })
    await vi.waitFor(() => expect(h.crop).toHaveBeenCalledTimes(1))
    await act(async () => {
      result.current.handleCancel()
      finishCrop(new Blob(["cropped"], { type: "image/png" }))
      await uploading
    })
    expect(h.upload).not.toHaveBeenCalled()
    expect(onComplete).not.toHaveBeenCalled()
    expect(h.toastError).not.toHaveBeenCalled()
  })

  it("stops the upload itself, and the processing after it never starts", async () => {
    h.upload.mockImplementation((_file: File, options?: { signal?: AbortSignal }) => untilAborted(options?.signal))
    const onComplete = vi.fn()
    const { result } = renderHook(() => useMediaEditor({ onComplete }))
    await act(async () => {
      await result.current.openEditor([new File(["x"], "clip.mp4", { type: "video/mp4" })])
    })
    act(() => {
      result.current.setEditorState({ ...DEFAULT_EDITOR_STATE, trim: { startTime: 1, endTime: 4 } })
    })

    let uploading: Promise<void> = Promise.resolve()
    act(() => {
      uploading = result.current.handleUploadCurrent()
    })
    await vi.waitFor(() => expect(h.upload).toHaveBeenCalledTimes(1))
    const signal = (h.upload.mock.calls[0]![1] as { signal: AbortSignal }).signal
    await act(async () => {
      result.current.handleCancel()
      await uploading
    })
    expect(signal.aborted).toBe(true)
    expect(h.processMedia).not.toHaveBeenCalled()
    expect(onComplete).not.toHaveBeenCalled()
    expect(h.toastError).not.toHaveBeenCalled()
    expect(result.current.isProcessing).toBe(false)
  })
})
