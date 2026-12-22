import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { renderHook, act, waitFor } from "@testing-library/react"
import { useMediaEditor } from "../use-media-editor"
import { detectMediaType } from "../utils"

// The editor hook pulls in the upload/api layer; these tests never reach
// handleUploadCurrent. `planUpload` is the size check made when a file is chosen.
const { planUpload, toastError } = vi.hoisted(() => ({
  planUpload: vi.fn(),
  toastError: vi.fn(),
}))
vi.mock("@/lib/api", () => ({
  processMedia: vi.fn(),
  uploadFile: vi.fn(),
  StorageExceededError: class extends Error {},
  planUpload: (file: File) => planUpload(file),
  uploadFailureText: (err: unknown) => (err instanceof Error ? err.message : "Upload failed"),
}))
vi.mock("sonner", () => ({ toast: { error: toastError } }))
vi.mock("@/hooks/use-file-upload", () => ({
  useFileUpload: () => ({
    upload: vi.fn(),
    isUploading: false,
    uploadError: null,
    clearError: vi.fn(),
    storageExceeded: { exceeded: false, usedBytes: 0, quotaBytes: 0, remainingBytes: 0, tier: "free" },
    clearStorageExceeded: vi.fn(),
  }),
}))

beforeEach(() => {
  planUpload.mockReset().mockResolvedValue({ route: "direct", checked: true })
  toastError.mockReset()
})

const AUDIO_DURATION = 42.5

/**
 * jsdom has no media pipeline, so <audio>/<video> never fire loadedmetadata.
 * Stand in for it: any media element created during the test resolves with a
 * known duration on the next tick.
 */
function stubMediaElements(opts: { duration?: number; fail?: boolean } = {}) {
  const realCreate = document.createElement.bind(document)
  return vi.spyOn(document, "createElement").mockImplementation(((tag: string, ...rest: unknown[]) => {
    const el = realCreate(tag, ...(rest as []))
    if (tag === "audio" || tag === "video") {
      const media = el as HTMLMediaElement
      Object.defineProperty(media, "duration", {
        configurable: true,
        get: () => opts.duration ?? AUDIO_DURATION,
      })
      Object.defineProperty(media, "src", {
        configurable: true,
        set() {
          setTimeout(() => {
            if (opts.fail) media.onerror?.(new Event("error"))
            else media.onloadedmetadata?.(new Event("loadedmetadata"))
          }, 0)
        },
        get: () => "",
      })
    }
    return el
  }) as typeof document.createElement)
}

function audioFile(name = "clip.mp3", type = "audio/mpeg") {
  return new File([new Uint8Array([1, 2, 3])], name, { type })
}

describe("useMediaEditor — audio", () => {
  let spy: ReturnType<typeof stubMediaElements> | null = null

  beforeEach(() => {
    vi.useRealTimers()
  })

  afterEach(() => {
    spy?.mockRestore()
    spy = null
  })

  // Regression: openEditor only probed image and video, so audio files reached
  // the modal with duration 0. TrimPanel is gated on duration > 0, so "Adjust
  // Audio" rendered nothing but the format dropdown.
  it("probes duration for audio so the trim panel can render", async () => {
    spy = stubMediaElements()
    const { result } = renderHook(() => useMediaEditor({ onComplete: vi.fn() }))

    await act(async () => {
      await result.current.openEditor([audioFile()])
    })

    await waitFor(() => expect(result.current.isOpen).toBe(true))
    expect(result.current.currentFile?.mediaType).toBe("audio")
    expect(result.current.currentFile?.duration).toBeCloseTo(AUDIO_DURATION)
  })

  it("still opens the editor when the audio probe fails", async () => {
    spy = stubMediaElements({ fail: true })
    const { result } = renderHook(() => useMediaEditor({ onComplete: vi.fn() }))

    await act(async () => {
      await result.current.openEditor([audioFile("broken.mp3")])
    })

    await waitFor(() => expect(result.current.isOpen).toBe(true))
    expect(result.current.currentFile?.duration).toBe(0)
  })

  it("treats a non-finite duration as unknown rather than propagating Infinity", async () => {
    spy = stubMediaElements({ duration: Number.NaN })
    const { result } = renderHook(() => useMediaEditor({ onComplete: vi.fn() }))

    await act(async () => {
      await result.current.openEditor([audioFile()])
    })

    await waitFor(() => expect(result.current.isOpen).toBe(true))
    expect(result.current.currentFile?.duration).toBe(0)
  })
})

describe("useMediaEditor — a file too large to upload", () => {
  // A video or audio file is sent as it is, so one too large is refused when
  // it is chosen, before any editing; the person is told why.
  it("is refused before the editor opens, with the refusal's own words", async () => {
    planUpload.mockResolvedValue({ route: "refused", error: new Error("clip.mp3 is 60 MB. The largest audio file you can upload is 50 MB.") })
    const { result } = renderHook(() => useMediaEditor({ onComplete: vi.fn() }))

    await act(async () => {
      await result.current.openEditor([audioFile()])
    })

    expect(result.current.isOpen).toBe(false)
    expect(toastError).toHaveBeenCalledWith("clip.mp3 is 60 MB. The largest audio file you can upload is 50 MB.")
  })

  it("checks the chosen files together, not one after another", async () => {
    const answers: Array<() => void> = []
    planUpload.mockImplementation(() => new Promise((resolve) => answers.push(() => resolve({ route: "direct", checked: false }))))
    const spyMedia = stubMediaElements()
    try {
      const { result } = renderHook(() => useMediaEditor({ onComplete: vi.fn() }))
      let opened: Promise<void> = Promise.resolve()
      act(() => {
        opened = result.current.openEditor([audioFile("a.mp3"), audioFile("b.mp3"), audioFile("c.mp3")])
      })
      // All three are asked before any answer arrives.
      await waitFor(() => expect(planUpload).toHaveBeenCalledTimes(3))
      await act(async () => {
        answers.forEach((answer) => answer())
        await opened
      })
      await waitFor(() => expect(result.current.isOpen).toBe(true))
    } finally {
      spyMedia.mockRestore()
    }
  })

  it("leaves an image to be checked when it is sent, after cropping", async () => {
    planUpload.mockResolvedValue({ route: "refused", error: new Error("too large") })
    const realImage = globalThis.Image
    globalThis.Image = class { onload: (() => void) | null = null; naturalWidth = 1; naturalHeight = 1; set src(_v: string) { setTimeout(() => this.onload?.(), 0) } } as unknown as typeof Image
    try {
      const { result } = renderHook(() => useMediaEditor({ onComplete: vi.fn() }))
      await act(async () => {
        await result.current.openEditor([new File(["x"], "photo.png", { type: "image/png" })])
      })
      expect(planUpload).not.toHaveBeenCalled()
      expect(result.current.isOpen).toBe(true)
    } finally {
      globalThis.Image = realImage
    }
  })
})

describe("detectMediaType", () => {
  it("classifies audio by mime type", () => {
    expect(detectMediaType(audioFile("a.mp3", "audio/mpeg"))).toBe("audio")
    expect(detectMediaType(audioFile("a.wav", "audio/wav"))).toBe("audio")
  })

  // Browsers often hand us an empty File.type for these, so the extension
  // fallback is the only thing keeping them out of the image branch.
  it("falls back to the extension for audio types browsers leave untyped", () => {
    for (const name of ["a.flac", "a.ogg", "a.opus", "a.aiff", "a.m4a", "a.aac"]) {
      expect(detectMediaType(new File([""], name, { type: "" }))).toBe("audio")
    }
  })
})
