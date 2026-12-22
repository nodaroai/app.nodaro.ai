import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

// The editor checks a file against the server's upload limits
// (GET /v1/uploads/limits) before it sends a byte, and says what was refused.

vi.mock("@/lib/supabase", () => ({
  createClient: () => ({
    auth: { getSession: () => Promise.resolve({ data: { session: null } }) },
  }),
}))

import {
  StorageExceededError,
  UPLOAD_LIMITS_FAILURE_MEMORY_MS,
  getUploadLimits,
  planUpload,
  uploadFailureText,
  uploadFile,
  uploadRefusalText,
} from "../api"
import {
  MAY_BE_TOO_LARGE_UNCHECKED_BYTES,
  UploadNotSentError,
  UploadRefusedError,
  UploadTooLargeError,
  directUploadCheck,
  parseUploadLimits,
  serverTooLargeRefusal,
  uploadTooLargeMessage,
} from "../upload-limits"
import { queryClient } from "../query-client"
import { useLocaleStore } from "../locale-store"

const MIB = 1024 * 1024

/** The server's answer with each kind's limit; a kind left out is absent from `direct`. */
function limitsBody(direct: Partial<Record<"image" | "audio" | "video" | "document", number>>) {
  const types: Record<string, string[]> = {
    image: ["image/png", "image/jpeg"],
    audio: ["audio/mpeg", "audio/x-m4a"],
    video: ["video/mp4", "video/quicktime"],
    document: ["application/pdf"],
  }
  return {
    data: {
      direct: Object.fromEntries(Object.entries(direct).map(([kind, maxBytes]) => [kind, { maxBytes, mimeTypes: types[kind] }])),
      large: { available: false, kinds: ["video", "audio"], maxBytes: 10 * 1024 * MIB, maxDurationSeconds: 1800 },
    },
  }
}

const LOWERED = limitsBody({ image: 25 * MIB, audio: 50 * MIB, video: 95 * MIB, document: 25 * MIB })

/** A file of `size` bytes without allocating them. */
function fileOf(name: string, type: string, size: number): File {
  const file = new File(["x"], name, { type })
  Object.defineProperty(file, "size", { value: size })
  return file
}

const UPLOADED = { data: { url: "https://cdn/f", thumbnailUrl: null, assetId: "a1", category: "video", filename: "f", mimeType: "video/mp4", sizeBytes: 1, metadata: null, r2Key: "k" } }

function json(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) } as unknown as Response
}

/** fetch stand-in: the limits route and the upload route answer separately. */
function routes({ limits, upload }: { limits: () => Promise<Response>; upload?: () => Promise<Response> }) {
  return vi.fn((url: string) => {
    if (url === "/v1/uploads/limits") return limits()
    if (url === "/v1/upload") return (upload ?? (() => Promise.resolve(json(UPLOADED))))()
    throw new Error(`unexpected fetch ${url}`)
  })
}

const sentUploads = (fetchMock: ReturnType<typeof routes>) => fetchMock.mock.calls.filter(([url]) => url === "/v1/upload").length
const limitRequests = (fetchMock: ReturnType<typeof routes>) => fetchMock.mock.calls.filter(([url]) => url === "/v1/uploads/limits").length

beforeEach(() => {
  queryClient.clear()
  useLocaleStore.setState({ locale: "en" })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("directUploadCheck", () => {
  const limits = parseUploadLimits(LOWERED)!

  it.each([
    ["image", "photo.png", "image/png", 25],
    ["audio", "talk.m4a", "audio/x-m4a", 50],
    ["video", "clip.mov", "video/quicktime", 95],
    ["document", "brief.pdf", "application/pdf", 25],
  ] as const)("refuses a %s one byte over its limit, and takes one at it", (kind, name, type, mb) => {
    expect(directUploadCheck(fileOf(name, type, mb * MIB), limits)).toEqual({ ok: true })
    expect(directUploadCheck(fileOf(name, type, mb * MIB + 1), limits)).toEqual({ ok: false, kind, sizeBytes: mb * MIB + 1, limitBytes: mb * MIB })
  })

  it("does not check a kind the server states no limit for", () => {
    const noVideo = parseUploadLimits(limitsBody({ image: 25 * MIB }))!
    expect(directUploadCheck(fileOf("clip.mp4", "video/mp4", 900 * MIB), noVideo)).toEqual({ ok: true })
  })

  it("does not check anything without limits", () => {
    expect(directUploadCheck(fileOf("clip.mp4", "video/mp4", 900 * MIB), null)).toEqual({ ok: true })
  })

  it("reads a type the server resolves by its top level (an alias), and leaves a type that says nothing to the server", () => {
    expect(directUploadCheck(fileOf("clip.m4v", "video/x-m4v", 96 * MIB), limits)).toMatchObject({ ok: false, kind: "video" })
    expect(directUploadCheck(fileOf("talk.webm", "audio/webm;codecs=opus", 51 * MIB), limits)).toMatchObject({ ok: false, kind: "audio" })
    expect(directUploadCheck(fileOf("clip.mp4", "", 900 * MIB), limits)).toEqual({ ok: true })
    expect(directUploadCheck(fileOf("clip.mp4", "application/octet-stream", 900 * MIB), limits)).toEqual({ ok: true })
  })
})

describe("parseUploadLimits", () => {
  it("drops a kind with a malformed limit instead of refusing on it", () => {
    const limits = parseUploadLimits({ data: { direct: { video: { maxBytes: "95", mimeTypes: ["video/mp4"] }, image: { maxBytes: 0, mimeTypes: [] }, audio: { maxBytes: 5 * MIB, mimeTypes: ["audio/mpeg"] } } } })
    expect(limits).toEqual({
      direct: { audio: { maxBytes: 5 * MIB, mimeTypes: ["audio/mpeg"] } },
      large: { available: false, kinds: [], maxBytes: 0, thresholdBytes: null },
    })
  })

  it("is null for an answer of another shape", () => {
    expect(parseUploadLimits({ error: { code: "unauthorized" } })).toBeNull()
    expect(parseUploadLimits(null)).toBeNull()
  })
})

describe("the refusal's words", () => {
  it("names the file, its size and the largest file of its kind", () => {
    expect(uploadTooLargeMessage({ fileName: "clip.mp4", sizeBytes: 120 * MIB, limitBytes: 95 * MIB, kind: "video" })).toBe(
      "clip.mp4 is 120 MB. The largest video you can upload is 95 MB.",
    )
    expect(uploadTooLargeMessage({ fileName: "photo.png", sizeBytes: 30 * MIB, limitBytes: 25 * MIB, kind: "image" })).toBe(
      "photo.png is 30 MB. The largest image you can upload is 25 MB.",
    )
    expect(uploadTooLargeMessage({ fileName: "talk.wav", sizeBytes: 60 * MIB, limitBytes: 50 * MIB, kind: "audio" })).toBe(
      "talk.wav is 60 MB. The largest audio file you can upload is 50 MB.",
    )
    expect(uploadTooLargeMessage({ fileName: "brief.pdf", sizeBytes: 26 * MIB, limitBytes: 25 * MIB, kind: "document" })).toBe(
      "brief.pdf is 26 MB. The largest document you can upload is 25 MB.",
    )
    expect(uploadTooLargeMessage({ fileName: "clip.mp4", sizeBytes: 600 * MIB, limitBytes: null, kind: null })).toBe(
      "clip.mp4 is 600 MB, more than this server takes in one upload.",
    )
  })

  it("never shows a file just over the limit as the limit itself", () => {
    expect(uploadTooLargeMessage({ fileName: "clip.mp4", sizeBytes: 95 * MIB + 1, limitBytes: 95 * MIB, kind: "video" })).toBe(
      "clip.mp4 is 95.1 MB. The largest video you can upload is 95 MB.",
    )
  })

  it("is in the interface language, with its number format", () => {
    useLocaleStore.setState({ locale: "de" })
    expect(uploadTooLargeMessage({ fileName: "clip.mp4", sizeBytes: 120.25 * MIB, limitBytes: 95 * MIB, kind: "video" })).toBe(
      "„clip.mp4“ ist 120,3 MB groß. Das größte Video, das du hochladen kannst, ist 95 MB groß.",
    )
  })
})

describe("serverTooLargeRefusal", () => {
  it("reads the upload route's refusal, with its kind and limit", () => {
    expect(serverTooLargeRefusal(400, { error: { code: "validation_error", message: "File too large (120.0 MB). Maximum for video: 95.0 MB" } })).toEqual({
      limitBytes: 95 * MIB,
      kind: "video",
    })
  })

  it("prefers the refusal's own fields over its words", () => {
    // The fields win where the words would say otherwise (a deployment's lowered limit, worded differently).
    expect(
      serverTooLargeRefusal(400, {
        error: { code: "validation_error", message: "File too large (40.0 MB). Maximum for image: 25.0 MB", reason: "file_too_large", limitBytes: 30 * MIB, sizeBytes: 40 * MIB, kind: "image" },
      }),
    ).toEqual({ limitBytes: 30 * MIB, kind: "image" })
    // The older routes' refusal now names its kind too.
    expect(
      serverTooLargeRefusal(400, {
        error: { code: "validation_error", message: "File too large. Maximum: 50 MB", reason: "file_too_large", limitBytes: 50 * MIB, sizeBytes: 51 * MIB, kind: "audio" },
      }),
    ).toEqual({ limitBytes: 50 * MIB, kind: "audio" })
    // Words in another language are read from the fields alone.
    expect(
      serverTooLargeRefusal(400, { error: { code: "validation_error", message: "Datei zu groß", reason: "file_too_large", limitBytes: 25 * MIB, kind: "image" } }),
    ).toEqual({ limitBytes: 25 * MIB, kind: "image" })
    // A kind the editor does not know is no kind; the limit still stands.
    expect(serverTooLargeRefusal(400, { error: { code: "validation_error", message: "x", reason: "file_too_large", limitBytes: 1024, kind: "data" } })).toEqual({ limitBytes: 1024, kind: null })
  })

  it("falls back to the words when the fields are missing or malformed", () => {
    expect(
      serverTooLargeRefusal(400, { error: { code: "validation_error", message: "File too large (120.0 MB). Maximum for video: 95.0 MB", reason: "file_too_large", limitBytes: "95" } }),
    ).toEqual({ limitBytes: 95 * MIB, kind: "video" })
    expect(serverTooLargeRefusal(400, { error: { code: "validation_error", message: "Something else", reason: "file_too_large" } })).toBeNull()
  })

  it("reads the older routes' refusal", () => {
    expect(serverTooLargeRefusal(400, { error: { code: "validation_error", message: "File too large. Maximum: 50 MB" } })).toEqual({ limitBytes: 50 * MIB, kind: null })
  })

  it("takes a 413 without the server's own answer as too large, with no limit", () => {
    expect(serverTooLargeRefusal(413, { statusCode: 413, code: "FST_REQ_FILE_TOO_LARGE", error: "Payload Too Large", message: "request file too large" })).toEqual({ limitBytes: null, kind: null })
    expect(serverTooLargeRefusal(413, null)).toEqual({ limitBytes: null, kind: null })
  })

  it("is not a full storage, a busy server or another validation refusal", () => {
    expect(serverTooLargeRefusal(413, { error: { code: "storage_limit_exceeded", message: "Storage limit exceeded" } })).toBeNull()
    expect(serverTooLargeRefusal(413, { error: { code: "upload_exceeds_server_budget", message: "…" } })).toBeNull()
    expect(serverTooLargeRefusal(400, { error: { code: "validation_error", message: "No file provided" } })).toBeNull()
  })
})

describe("uploadFile checks the file before sending it", () => {
  it("refuses a file over its kind's limit without sending a byte", async () => {
    const fetchMock = routes({ limits: () => Promise.resolve(json(LOWERED)) })
    vi.stubGlobal("fetch", fetchMock)

    const err = await uploadFile(fileOf("clip.mp4", "video/mp4", 120 * MIB)).catch((e: unknown) => e)

    expect(err).toBeInstanceOf(UploadTooLargeError)
    expect(err).not.toBeInstanceOf(StorageExceededError)
    expect((err as Error).message).toBe("clip.mp4 is 120 MB. The largest video you can upload is 95 MB.")
    expect(sentUploads(fetchMock)).toBe(0)
  })

  it("sends a file within its limit", async () => {
    const fetchMock = routes({ limits: () => Promise.resolve(json(LOWERED)) })
    vi.stubGlobal("fetch", fetchMock)

    await expect(uploadFile(fileOf("clip.mp4", "video/mp4", 90 * MIB))).resolves.toMatchObject({ url: "https://cdn/f" })
    expect(sentUploads(fetchMock)).toBe(1)
  })

  it.each([
    ["answers an error", () => Promise.resolve(json({ error: { code: "not_found" } }, 404))],
    ["cannot be reached", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["answers another shape", () => Promise.resolve(json({ ok: true }))],
  ])("sends the file when the limits route %s, and lets the server decide", async (_, limits) => {
    const fetchMock = routes({ limits })
    vi.stubGlobal("fetch", fetchMock)

    await expect(uploadFile(fileOf("clip.mp4", "video/mp4", 120 * MIB))).resolves.toMatchObject({ url: "https://cdn/f" })
    expect(sentUploads(fetchMock)).toBe(1)
  })

  it("asks once for uploads that start together, and keeps the answer for the next", async () => {
    let answer: (r: Response) => void = () => undefined
    const fetchMock = routes({ limits: () => new Promise<Response>((resolve) => { answer = resolve }) })
    vi.stubGlobal("fetch", fetchMock)

    const together = Promise.all([
      uploadFile(fileOf("a.mp4", "video/mp4", MIB)),
      uploadFile(fileOf("b.png", "image/png", MIB)),
      uploadFile(fileOf("c.mp3", "audio/mpeg", MIB)),
    ])
    await vi.waitFor(() => expect(limitRequests(fetchMock)).toBe(1))
    answer(json(LOWERED))
    await together
    await uploadFile(fileOf("d.mp4", "video/mp4", MIB))

    expect(limitRequests(fetchMock)).toBe(1)
    expect(sentUploads(fetchMock)).toBe(4)
  })

  it("remembers a failed request for a while, so later uploads go unchecked at once, then asks again", async () => {
    const limits = vi.fn<() => Promise<Response>>()
      .mockResolvedValueOnce(json({ error: { code: "internal_error" } }, 500))
      .mockResolvedValueOnce(json(LOWERED))
    const fetchMock = routes({ limits })
    vi.stubGlobal("fetch", fetchMock)
    const start = Date.now()
    const now = vi.spyOn(Date, "now").mockReturnValue(start)

    expect(await getUploadLimits()).toBeNull()
    now.mockReturnValue(start + UPLOAD_LIMITS_FAILURE_MEMORY_MS - 1)
    expect(await getUploadLimits()).toBeNull()
    // Sent unchecked, without waiting on the limits again.
    await expect(uploadFile(fileOf("clip.mp4", "video/mp4", 120 * MIB))).resolves.toMatchObject({ url: "https://cdn/f" })
    expect(limits).toHaveBeenCalledTimes(1)

    now.mockReturnValue(start + UPLOAD_LIMITS_FAILURE_MEMORY_MS)
    expect(await getUploadLimits()).toEqual(parseUploadLimits(LOWERED))
    expect(limits).toHaveBeenCalledTimes(2)
    expect(sentUploads(fetchMock)).toBe(1)
  })

  it("plans a refusal with the same error it throws", async () => {
    vi.stubGlobal("fetch", routes({ limits: () => Promise.resolve(json(LOWERED)) }))
    const plan = await planUpload(fileOf("clip.mp4", "video/mp4", 120 * MIB))
    expect(plan.route).toBe("refused")
    expect(await planUpload(fileOf("clip.mp4", "video/mp4", 95 * MIB))).toEqual({ route: "direct", checked: true })
  })
})

describe("uploadFile says the server's refusals truthfully", () => {
  it("words the server's too-large refusal like its own, never as a full storage", async () => {
    vi.stubGlobal("fetch", routes({
      limits: () => Promise.resolve(json({ error: { code: "not_found" } }, 404)),
      upload: () => Promise.resolve(json({ error: { code: "validation_error", message: "File too large (120.0 MB). Maximum for video: 95.0 MB" } }, 400)),
    }))

    const err = await uploadFile(fileOf("clip.mp4", "video/mp4", 120 * MIB)).catch((e: unknown) => e)

    expect(err).toBeInstanceOf(UploadTooLargeError)
    expect((err as Error).message).toBe("clip.mp4 is 120 MB. The largest video you can upload is 95 MB.")
  })

  it("keeps a full storage a storage refusal", async () => {
    vi.stubGlobal("fetch", routes({
      limits: () => Promise.resolve(json(LOWERED)),
      upload: () => Promise.resolve(json({ error: { code: "storage_limit_exceeded", message: "Storage limit exceeded", usedBytes: 1, quotaBytes: 1, remainingBytes: 0, tier: "free" } }, 413)),
    }))

    await expect(uploadFile(fileOf("clip.mp4", "video/mp4", MIB))).rejects.toBeInstanceOf(StorageExceededError)
  })

  it("says a busy server in the interface language", async () => {
    useLocaleStore.setState({ locale: "de" })
    vi.stubGlobal("fetch", routes({
      limits: () => Promise.resolve(json(LOWERED)),
      upload: () => Promise.resolve(json({ error: { code: "uploads_busy", message: "The server is busy with other uploads" } }, 503)),
    }))

    await expect(uploadFile(fileOf("clip.mp4", "video/mp4", MIB))).rejects.toThrow("Der Server verarbeitet")
  })

  it("names the file when the upload got no answer at all", async () => {
    vi.stubGlobal("fetch", routes({
      limits: () => Promise.resolve(json(LOWERED)),
      upload: () => Promise.reject(new TypeError("Failed to fetch")),
    }))

    const err = await uploadFile(fileOf("clip.mp4", "video/mp4", MIB)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(UploadNotSentError)
    expect((err as Error).message).toBe("clip.mp4 could not be sent. Check your connection and try again.")
  })
})

describe("uploadRefusalText / uploadFailureText", () => {
  const tooLarge = new UploadTooLargeError({ fileName: "clip.mp4", sizeBytes: 120 * MIB, limitBytes: 95 * MIB, kind: "video" })

  it("gives a typed refusal's own sentence, and nothing for any other error", () => {
    expect(uploadRefusalText(tooLarge)).toBe(tooLarge.message)
    expect(uploadRefusalText(new UploadNotSentError("clip.mp4"))).toContain("clip.mp4")
    expect(uploadRefusalText(new Error("Upload failed: x"))).toBeUndefined()
  })

  it("shows a worded refusal, and never an error's technical text", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    expect(uploadFailureText(tooLarge)).toBe(tooLarge.message)
    expect(uploadFailureText(new UploadRefusedError("Upload failed: Unsupported file type"))).toBe("Upload failed: Unsupported file type")
    expect(uploadFailureText(new Error("Failed to create mask blob"), "mask.png")).toBe("mask.png could not be uploaded.")
    expect(uploadFailureText(new Error("Media processing failed"))).toBe("The file could not be uploaded.")
    expect(uploadFailureText("??")).toBe("The file could not be uploaded.")
    // Kept for debugging, off the screen.
    expect(warn).toHaveBeenCalledWith("[upload] failed:", expect.objectContaining({ message: "Failed to create mask blob" }))
  })

  it("is in the interface language", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    useLocaleStore.setState({ locale: "de" })
    expect(uploadFailureText(new Error("Canvas toBlob failed"), "photo.png")).toBe("„photo.png“ konnte nicht hochgeladen werden.")
  })

  it("passes the server's own worded refusal through uploadFile", async () => {
    vi.stubGlobal("fetch", routes({
      limits: () => Promise.resolve(json(LOWERED)),
      upload: () => Promise.resolve(json({ error: { code: "validation_error", message: "Unsupported file type: video/x-matroska" } }, 400)),
    }))
    const err = await uploadFile(fileOf("clip.mkv", "video/mp4", MIB)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(UploadRefusedError)
    expect(uploadFailureText(err, "clip.mkv")).toBe("Unsupported file type: video/x-matroska")
  })
})

describe("a file edited before it is sent", () => {
  it("says the size is the one after editing", () => {
    expect(uploadTooLargeMessage({ fileName: "photo.png", sizeBytes: 30 * MIB, limitBytes: 25 * MIB, kind: "image", edited: true })).toBe(
      "After editing, photo.png is 30 MB. The largest image you can upload is 25 MB.",
    )
  })

  it("is refused by uploadFile with that sentence", async () => {
    vi.stubGlobal("fetch", routes({ limits: () => Promise.resolve(json(LOWERED)) }))
    await expect(uploadFile(fileOf("photo.png", "image/png", 30 * MIB), undefined, { edited: true })).rejects.toThrow(
      "After editing, photo.png is 30 MB. The largest image you can upload is 25 MB.",
    )
  })

  it("leaves a file sent as picked worded as before", async () => {
    vi.stubGlobal("fetch", routes({ limits: () => Promise.resolve(json(LOWERED)) }))
    await expect(uploadFile(fileOf("photo.png", "image/png", 30 * MIB))).rejects.toThrow("photo.png is 30 MB. The largest image you can upload is 25 MB.")
  })
})

describe("an upload that got no answer", () => {
  const cut = () => Promise.reject(new TypeError("Failed to fetch"))

  it("may have been cut for its size: a large file sent with no limits known", async () => {
    vi.stubGlobal("fetch", routes({ limits: () => Promise.reject(new TypeError("Failed to fetch")), upload: cut }))
    await expect(uploadFile(fileOf("clip.mp4", "video/mp4", MAY_BE_TOO_LARGE_UNCHECKED_BYTES + 1))).rejects.toThrow(
      "clip.mp4 could not be sent. Check your connection, or try a smaller file.",
    )
  })

  it("is a connection problem when the file was checked, or is small", async () => {
    vi.stubGlobal("fetch", routes({ limits: () => Promise.resolve(json(limitsBody({ video: 500 * MIB }))), upload: cut }))
    await expect(uploadFile(fileOf("clip.mp4", "video/mp4", 120 * MIB))).rejects.toThrow("clip.mp4 could not be sent. Check your connection and try again.")

    queryClient.clear()
    vi.stubGlobal("fetch", routes({ limits: () => Promise.reject(new TypeError("Failed to fetch")), upload: cut }))
    await expect(uploadFile(fileOf("clip.mp4", "video/mp4", MAY_BE_TOO_LARGE_UNCHECKED_BYTES))).rejects.toThrow(
      "clip.mp4 could not be sent. Check your connection and try again.",
    )
  })
})
