import { afterEach, describe, it, expect, vi, beforeEach } from "vitest"
import { renderHook, act } from "@testing-library/react"

// ---------------------------------------------------------------------------
// Mocks — use vi.hoisted so class is available when vi.mock factory runs
// ---------------------------------------------------------------------------

const { mockUploadFile, MockStorageExceededError } = vi.hoisted(() => {
  const mockUploadFile = vi.fn()

  class MockStorageExceededError extends Error {
    readonly usedBytes: number
    readonly quotaBytes: number
    readonly remainingBytes: number
    readonly tier: string

    constructor(message: string, usedBytes: number, quotaBytes: number, remainingBytes: number, tier: string) {
      super(message)
      this.name = "StorageExceededError"
      this.usedBytes = usedBytes
      this.quotaBytes = quotaBytes
      this.remainingBytes = remainingBytes
      this.tier = tier
    }
  }

  return { mockUploadFile, MockStorageExceededError }
})

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>()
  return {
    ...actual,
    uploadFile: (...args: unknown[]) => mockUploadFile(...args),
    StorageExceededError: MockStorageExceededError,
    isFinalUploadFailure: (err: unknown) => err instanceof MockStorageExceededError || actual.isFinalUploadFailure(err),
  }
})

vi.mock("../use-auth", () => ({
  useAuth: () => ({ user: { id: "user-1" } }),
}))

// ---------------------------------------------------------------------------
// Import (after mocks)
// ---------------------------------------------------------------------------

import { useFileUpload } from "../use-file-upload"
import { UploadLaneError, UploadTooLargeError } from "@/lib/upload-limits"
import { isUploadCancelled, showUpload, useUploadTracker } from "@/lib/upload-tracker"

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("useFileUpload", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("has correct initial state", () => {
    const { result } = renderHook(() => useFileUpload())

    expect(result.current.isUploading).toBe(false)
    expect(result.current.uploadError).toBeNull()
    expect(result.current.storageExceeded.exceeded).toBe(false)
  })

  it("returns upload result on success", async () => {
    const uploadResult = { url: "https://example.com/file.png", key: "file.png" }
    mockUploadFile.mockResolvedValue(uploadResult)
    const { result } = renderHook(() => useFileUpload())

    let returned: unknown
    await act(async () => {
      returned = await result.current.upload(new File(["test"], "test.png"))
    })

    expect(returned).toEqual(uploadResult)
    expect(result.current.isUploading).toBe(false)
    expect(result.current.uploadError).toBeNull()
  })

  it("sets uploadError on generic Error", async () => {
    mockUploadFile.mockRejectedValue(new Error("Network error"))
    const { result } = renderHook(() => useFileUpload())

    let caught: unknown
    await act(async () => {
      try {
        await result.current.upload(new File(["test"], "test.png"))
      } catch (e) {
        caught = e
      }
    })

    expect(caught).toBeInstanceOf(Error)
    expect(result.current.uploadError).toBe("test.png could not be uploaded.")
    expect(result.current.isUploading).toBe(false)
  })

  it("sets storageExceeded state on StorageExceededError", async () => {
    const err = new MockStorageExceededError("Storage full", 900, 1000, 100, "free")
    mockUploadFile.mockRejectedValue(err)
    const { result } = renderHook(() => useFileUpload())

    let caught: unknown
    await act(async () => {
      try {
        await result.current.upload(new File(["test"], "test.png"))
      } catch (e) {
        caught = e
      }
    })

    expect(caught).toBeInstanceOf(MockStorageExceededError)
    expect(result.current.storageExceeded.exceeded).toBe(true)
    expect(result.current.storageExceeded.usedBytes).toBe(900)
    expect(result.current.storageExceeded.quotaBytes).toBe(1000)
    expect(result.current.storageExceeded.remainingBytes).toBe(100)
    expect(result.current.storageExceeded.tier).toBe("free")
  })

  it("a file too large to upload says so, and never reads as a full storage", async () => {
    const err = new UploadTooLargeError({ fileName: "clip.mp4", sizeBytes: 120 * 1024 * 1024, limitBytes: 95 * 1024 * 1024, kind: "video" })
    mockUploadFile.mockRejectedValue(err)
    const { result } = renderHook(() => useFileUpload())

    await act(async () => {
      await result.current.upload(new File(["test"], "clip.mp4")).catch(() => undefined)
    })

    expect(result.current.uploadError).toBe("clip.mp4 is 120 MB. The largest video you can upload is 95 MB.")
    expect(result.current.storageExceeded.exceeded).toBe(false)
  })

  it("re-throws the error after setting state", async () => {
    const error = new Error("Upload failed")
    mockUploadFile.mockRejectedValue(error)
    const { result } = renderHook(() => useFileUpload())

    let caught: unknown
    await act(async () => {
      try {
        await result.current.upload(new File(["test"], "test.png"))
      } catch (e) {
        caught = e
      }
    })

    expect(caught).toBe(error)
  })

  it("clearError resets uploadError to null", async () => {
    mockUploadFile.mockRejectedValue(new Error("fail"))
    const { result } = renderHook(() => useFileUpload())

    await act(async () => {
      try {
        await result.current.upload(new File(["test"], "test.png"))
      } catch {
        // expected
      }
    })

    expect(result.current.uploadError).toBe("test.png could not be uploaded.")

    act(() => {
      result.current.clearError()
    })

    expect(result.current.uploadError).toBeNull()
  })

  it("clearStorageExceeded resets storage state", async () => {
    const err = new MockStorageExceededError("Storage full", 900, 1000, 100, "free")
    mockUploadFile.mockRejectedValue(err)
    const { result } = renderHook(() => useFileUpload())

    await act(async () => {
      try {
        await result.current.upload(new File(["test"], "test.png"))
      } catch {
        // expected
      }
    })

    expect(result.current.storageExceeded.exceeded).toBe(true)

    act(() => {
      result.current.clearStorageExceeded()
    })

    expect(result.current.storageExceeded.exceeded).toBe(false)
  })

  it("sends no account id (the server stores the file for the signed-in account)", async () => {
    mockUploadFile.mockResolvedValue({ url: "https://example.com/f.png", key: "f.png" })
    const { result } = renderHook(() => useFileUpload())
    const file = new File(["test"], "test.png")

    await act(async () => {
      await result.current.upload(file)
    })

    expect(mockUploadFile).toHaveBeenCalledWith(file, undefined, expect.objectContaining({ signal: expect.any(AbortSignal), onProgress: expect.any(Function) }))
  })
})

/** An upload whose every try is settled by the test, with the progress and signal it was given. */
function controlledUploads() {
  const tries: { file: File; signal: AbortSignal; onProgress: (loaded: number, total: number) => void; resolve: (v: unknown) => void; reject: (e: unknown) => void }[] = []
  mockUploadFile.mockImplementation(
    (file: File, _user: string, options: { signal: AbortSignal; onProgress: (loaded: number, total: number) => void }) =>
      new Promise((resolve, reject) => {
        tries.push({ file, signal: options.signal, onProgress: options.onProgress, resolve, reject })
      }),
  )
  return tries
}

describe("useFileUpload: progress, cancel, a failure kept on screen, retry", () => {
  const hides: (() => void)[] = []
  beforeEach(() => {
    vi.clearAllMocks()
    useUploadTracker.setState({ uploads: {}, views: {} })
  })
  afterEach(() => {
    while (hides.length) hides.pop()!()
  })

  it("does not re-render its component on every progress tick (only the status shows the bytes sent)", async () => {
    const tries = controlledUploads()
    let renders = 0
    const { result } = renderHook(() => {
      renders++
      return useFileUpload("node-1")
    })
    const file = new File(["x".repeat(100)], "clip.mp4")
    let done: Promise<unknown> = Promise.resolve()
    act(() => {
      done = result.current.upload(file)
    })
    await vi.waitFor(() => expect(tries).toHaveLength(1))
    expect(result.current.isUploading).toBe(true)
    const before = renders
    act(() => tries[0]!.onProgress(40, 100))
    act(() => tries[0]!.onProgress(70, 100))
    act(() => tries[0]!.onProgress(100, 100))
    expect(renders).toBe(before)
    expect(useUploadTracker.getState().uploads["node-1"]).toMatchObject({ loaded: 100 })
    await act(async () => {
      tries[0]!.resolve({ url: "u" })
      await done
    })
    expect(result.current.isUploading).toBe(false)
  })

  it("cancel stops the request and rejects as cancelled, with no error to show", async () => {
    const tries = controlledUploads()
    const { result } = renderHook(() => useFileUpload("node-1"))
    let done: Promise<unknown> = Promise.resolve()
    act(() => {
      done = result.current.upload(new File(["x"], "clip.mp4"))
    })
    await vi.waitFor(() => expect(tries).toHaveLength(1))
    tries[0]!.signal.addEventListener("abort", () => tries[0]!.reject(tries[0]!.signal.reason))
    let caught: unknown
    await act(async () => {
      result.current.cancel()
      caught = await done.catch((e: unknown) => e)
    })
    expect(tries[0]!.signal.aborted).toBe(true)
    expect(isUploadCancelled(caught)).toBe(true)
    expect(result.current.uploadError).toBeNull()
    expect(result.current.isUploading).toBe(false)
  })

  it("a failure on screen keeps the file; retry sends the same file again and finishes the same call", async () => {
    hides.push(showUpload("node-1"))
    const tries = controlledUploads()
    const { result } = renderHook(() => useFileUpload("node-1"))
    const file = new File(["x"], "clip.mp4")
    let done: Promise<unknown> = Promise.resolve()
    act(() => {
      done = result.current.upload(file)
    })
    await vi.waitFor(() => expect(tries).toHaveLength(1))
    await act(async () => {
      tries[0]!.reject(new UploadLaneError("interrupted", "clip.mp4"))
    })
    expect(result.current.failedFile).toBe(file)
    const failed = useUploadTracker.getState().uploads["node-1"]
    expect(failed?.phase === "failed" && failed.resumable).toBe(true)
    expect(failed?.phase === "failed" && failed.reason).toBe("The upload of clip.mp4 was interrupted. Try again to continue from where it stopped.")

    act(() => result.current.retry())
    await vi.waitFor(() => expect(tries).toHaveLength(2))
    // The same File: the SDK finds its kept retry key by it, so a large upload continues and nothing is stored twice.
    expect(tries[1]!.file).toBe(file)
    await act(async () => {
      tries[1]!.resolve({ url: "stored" })
    })
    await expect(done).resolves.toEqual({ url: "stored" })
    expect(result.current.failedFile).toBeNull()
  })

  it("a file too large is told at once (never kept for a retry)", async () => {
    hides.push(showUpload("node-1"))
    mockUploadFile.mockRejectedValue(new UploadTooLargeError({ fileName: "clip.mp4", sizeBytes: 2, limitBytes: 1, kind: "video" }))
    const { result } = renderHook(() => useFileUpload("node-1"))
    await act(async () => {
      await result.current.upload(new File(["x"], "clip.mp4")).catch(() => undefined)
    })
    expect(result.current.uploadError).toContain("clip.mp4")
    expect(result.current.failedFile).toBeNull()
  })
})

describe("useFileUpload: the console", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useUploadTracker.setState({ uploads: {}, views: {} })
  })

  it("writes one failure to the console once, however many places word it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    // A step that failed on the way (its text is technical: the console gets it, the screen does not).
    mockUploadFile.mockRejectedValueOnce(new Error("canvas failed"))
    const { result } = renderHook(() => useFileUpload("node-1"))
    let caught: unknown
    await act(async () => {
      await result.current.upload(new File(["x"], "clip.mp4")).catch((err: unknown) => {
        caught = err
      })
    })
    expect(result.current.uploadError).toBe("clip.mp4 could not be uploaded.")
    // The caller words it again for its own message.
    const { uploadFailureText } = await import("@/lib/api")
    uploadFailureText(caught, "clip.mp4")
    const uploadWarnings = warn.mock.calls.filter(([first]) => first === "[upload] failed:")
    expect(uploadWarnings).toHaveLength(1)
    warn.mockRestore()
  })
})
