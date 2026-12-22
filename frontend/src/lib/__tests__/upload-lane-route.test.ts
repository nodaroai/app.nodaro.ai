import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

// The editor sends a video or audio file through the large-upload lane only
// when the deployment turned automatic lane use on (`large.thresholdBytes`),
// and the file is over that threshold (or over its kind's direct limit, when
// that is lower). Otherwise the upload is exactly as before: one request, or
// refused before a byte is sent when the file is over its direct limit.

vi.mock("@/lib/supabase", () => ({
  createClient: () => ({
    auth: { getSession: () => Promise.resolve({ data: { session: null } }) },
  }),
}))

const lane = vi.hoisted(() => ({ uploadWithSdk: vi.fn() }))
vi.mock("@/lib/sdk-upload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../sdk-upload")>()
  return { ...actual, uploadWithSdk: lane.uploadWithSdk }
})

import { StorageExceededError, planUpload, uploadFailureText, uploadFile } from "../api"
import { SdkUploadFailed, type SdkUploadFailure } from "../sdk-upload"
import { TYPE_TABLE_MAX_ENTRIES, UploadLaneError, UploadRefusedError, UploadTooLargeError, parseUploadLimits, uploadRouteOf, type UploadLimits } from "../upload-limits"
import { queryClient } from "../query-client"
import { useLocaleStore } from "../locale-store"

const MIB = 1024 * 1024
const DIRECT_VIDEO = 95 * MIB
const DIRECT_AUDIO = 50 * MIB
const LANE_MAX = 10 * 1024 * MIB

function limitsBody(large: Record<string, unknown> | undefined) {
  return {
    data: {
      direct: {
        image: { maxBytes: 25 * MIB, mimeTypes: ["image/png"] },
        audio: { maxBytes: DIRECT_AUDIO, mimeTypes: ["audio/mpeg"] },
        video: { maxBytes: DIRECT_VIDEO, mimeTypes: ["video/mp4"] },
      },
      ...(large ? { large } : {}),
    },
  }
}

const laneOn = (thresholdBytes: number | null, extra: Record<string, unknown> = {}) =>
  limitsBody({ available: true, kinds: ["video", "audio"], maxBytes: LANE_MAX, maxDurationSeconds: 1800, thresholdBytes, uploadOrigin: "https://storage.example", ...extra })

const parsed = (body: unknown): UploadLimits => parseUploadLimits(body)!

function fileOf(name: string, type: string, size: number): File {
  const file = new File(["x"], name, { type })
  Object.defineProperty(file, "size", { value: size })
  return file
}

const video = (size: number) => fileOf("clip.mp4", "video/mp4", size)

describe("uploadRouteOf", () => {
  it("never uses the lane while the switch is off (no threshold): a file over its limit is refused, as before", () => {
    for (const body of [laneOn(null), limitsBody(undefined), limitsBody({ available: true, kinds: ["video"], maxBytes: LANE_MAX })]) {
      const limits = parsed(body)
      expect(uploadRouteOf(video(DIRECT_VIDEO), limits)).toEqual({ route: "direct" })
      expect(uploadRouteOf(video(DIRECT_VIDEO + 1), limits)).toEqual({ route: "refused", kind: "video", sizeBytes: DIRECT_VIDEO + 1, limitBytes: DIRECT_VIDEO })
    }
  })

  it("a threshold below the direct limit: over it goes through the lane, at it stays direct", () => {
    const limits = parsed(laneOn(64 * MIB))
    expect(uploadRouteOf(video(64 * MIB), limits)).toEqual({ route: "direct" })
    expect(uploadRouteOf(video(64 * MIB + 1), limits)).toEqual({ route: "lane", directTakes: true, kind: "video", directLimitBytes: DIRECT_VIDEO })
    expect(uploadRouteOf(video(DIRECT_VIDEO), limits)).toEqual({ route: "lane", directTakes: true, kind: "video", directLimitBytes: DIRECT_VIDEO })
    expect(uploadRouteOf(video(DIRECT_VIDEO + 1), limits)).toEqual({ route: "lane", directTakes: false, kind: "video", directLimitBytes: DIRECT_VIDEO })
  })

  it("a threshold above the direct limit: the direct limit is where the lane begins", () => {
    const limits = parsed(laneOn(200 * MIB))
    expect(uploadRouteOf(video(DIRECT_VIDEO), limits)).toEqual({ route: "direct" })
    expect(uploadRouteOf(video(DIRECT_VIDEO + 1), limits)).toEqual({ route: "lane", directTakes: false, kind: "video", directLimitBytes: DIRECT_VIDEO })
    // An audio file follows its own (lower) direct limit.
    expect(uploadRouteOf(fileOf("talk.mp3", "audio/mpeg", DIRECT_AUDIO + 1), limits)).toEqual({ route: "lane", directTakes: false, kind: "audio", directLimitBytes: DIRECT_AUDIO })
  })

  it("refuses a file over the lane's own limit with that limit, and takes one at it", () => {
    const limits = parsed(laneOn(64 * MIB))
    expect(uploadRouteOf(video(LANE_MAX), limits)).toEqual({ route: "lane", directTakes: false, kind: "video", directLimitBytes: DIRECT_VIDEO })
    expect(uploadRouteOf(video(LANE_MAX + 1), limits)).toEqual({ route: "refused", kind: "video", sizeBytes: LANE_MAX + 1, limitBytes: LANE_MAX })
  })

  it("a file within its direct limit stays direct when the lane's limit is below it", () => {
    const limits = parsed(laneOn(10 * MIB, { maxBytes: 20 * MIB }))
    expect(uploadRouteOf(video(30 * MIB), limits)).toEqual({ route: "direct" })
  })

  it("never sends an image, or a kind the lane does not take, through the lane", () => {
    const limits = parsed(laneOn(1, { kinds: ["video"] }))
    expect(uploadRouteOf(fileOf("photo.png", "image/png", 2 * MIB), limits)).toEqual({ route: "direct" })
    expect(uploadRouteOf(fileOf("talk.mp3", "audio/mpeg", DIRECT_AUDIO + 1), limits)).toMatchObject({ route: "refused", limitBytes: DIRECT_AUDIO })
  })

  it("never uses a closed lane, whatever its threshold", () => {
    const limits = parsed(laneOn(64 * MIB, { available: false }))
    expect(uploadRouteOf(video(70 * MIB), limits)).toEqual({ route: "direct" })
    expect(uploadRouteOf(video(DIRECT_VIDEO + 1), limits)).toMatchObject({ route: "refused", limitBytes: DIRECT_VIDEO })
  })

  it("takes a malformed threshold as no threshold, and any finite one above zero as the SDK does", () => {
    for (const thresholdBytes of [0, -1, "64", Number.NaN, Number.POSITIVE_INFINITY, null]) {
      expect(parsed(laneOn(null, { thresholdBytes })).large.thresholdBytes).toBeNull()
    }
    expect(parsed(laneOn(null, { thresholdBytes: 1.5 })).large.thresholdBytes).toBe(1.5)
  })

  it("reads type tables only up to the SDK's size, and without them past it", () => {
    const tables = (n: number) => ({
      aliases: Object.fromEntries(Array.from({ length: n }, (_, i) => [`x/a${i}`, "video/mp4"])),
      extensions: { mkv: "video/x-matroska" },
      uninformative: ["application/octet-stream"],
    })
    const withTables = (typeResolution: unknown) => parseUploadLimits({ data: { ...laneOn(64 * MIB).data, typeResolution } })!
    expect(withTables(tables(TYPE_TABLE_MAX_ENTRIES)).typeResolution).toBeDefined()
    expect(withTables(tables(TYPE_TABLE_MAX_ENTRIES + 1)).typeResolution).toBeUndefined()
    const longList = { ...tables(1), uninformative: Array.from({ length: TYPE_TABLE_MAX_ENTRIES + 1 }, (_, i) => `x/u${i}`) }
    expect(withTables(longList).typeResolution).toBeUndefined()
  })

  it("reads a file's kind for the lane the SDK's way: a type the SDK gives no kind keeps today's route and refusal", () => {
    const limits = parsed(laneOn(64 * MIB))
    for (const [name, type] of [["film.mkv", "video/x-matroska"], ["clip.3gp", "video/3gpp"], ["take.aiff", "audio/aiff"]] as const) {
      const limit = type.startsWith("audio/") ? DIRECT_AUDIO : DIRECT_VIDEO
      // The editor's own reading still knows its kind for the direct limit: over it, refused as before.
      expect(uploadRouteOf(fileOf(name, type, 300 * MIB), limits)).toEqual({ route: "refused", kind: type.split("/")[0], sizeBytes: 300 * MIB, limitBytes: limit })
      // Under it, sent in one request, as before: never planned for the lane.
      expect(uploadRouteOf(fileOf(name, type, limit), limits)).toEqual({ route: "direct" })
    }
    // A type the SDK knows by its alias goes through the lane.
    expect(uploadRouteOf(fileOf("clip.m4v", "video/x-m4v", 70 * MIB), limits)).toMatchObject({ route: "lane", kind: "video" })
  })

  it("reads a file's kind with the server's typeResolution when the limits carry it", () => {
    const typeResolution = { aliases: { "VIDEO/X-MATROSKA": "video/mp4" }, extensions: { mp4: "video/mp4" }, uninformative: ["application/octet-stream"] }
    const limits = parsed({ data: { ...laneOn(64 * MIB).data, typeResolution } })
    expect(limits.typeResolution).toEqual({ aliases: { "video/x-matroska": "video/mp4" }, extensions: { mp4: "video/mp4" }, uninformative: ["application/octet-stream"] })
    expect(uploadRouteOf(fileOf("film.mkv", "video/x-matroska", 300 * MIB), limits)).toMatchObject({ route: "lane", kind: "video", directTakes: false })
    // Named by its extension only, as the server reads it.
    expect(uploadRouteOf(fileOf("clip.mp4", "application/octet-stream", 70 * MIB), limits)).toMatchObject({ route: "lane", kind: "video" })
    // A malformed table is left out: the SDK's own tables are used.
    expect(parsed({ data: { ...laneOn(64 * MIB).data, typeResolution: { ...typeResolution, uninformative: [1] } } }).typeResolution).toBeUndefined()
  })

  it("sends unchecked without limits", () => {
    expect(uploadRouteOf(video(LANE_MAX * 2), null)).toEqual({ route: "direct" })
  })
})

function json(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) } as unknown as Response
}

const UPLOADED = { url: "https://cdn/f", thumbnailUrl: "https://cdn/t", assetId: "a1", category: "video", filename: "clip.mp4", mimeType: "video/mp4", sizeBytes: 1, metadata: { width: 1920, height: 1080, durationSeconds: 12 }, r2Key: "k" }

function stubServer(limits: unknown) {
  const fetchMock = vi.fn((url: string) => {
    if (url === "/v1/uploads/limits") return Promise.resolve(json(limits))
    if (url === "/v1/upload") return Promise.resolve(json({ data: UPLOADED }))
    throw new Error(`unexpected fetch ${url}`)
  })
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

beforeEach(() => {
  queryClient.clear()
  useLocaleStore.setState({ locale: "en" })
  lane.uploadWithSdk.mockReset().mockResolvedValue(UPLOADED)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("uploadFile and the lane", () => {
  it("plans and sends a file over the threshold through the lane, with its progress and cancel", async () => {
    const fetchMock = stubServer(laneOn(64 * MIB))
    await expect(planUpload(video(70 * MIB))).resolves.toEqual({ route: "lane", directTakes: true, kind: "video", directLimitBytes: DIRECT_VIDEO })

    const onProgress = vi.fn()
    const signal = new AbortController().signal
    await expect(uploadFile(video(70 * MIB), undefined, { onProgress, signal })).resolves.toMatchObject({ url: "https://cdn/f", metadata: { width: 1920 } })

    expect(lane.uploadWithSdk).toHaveBeenCalledTimes(1)
    expect(lane.uploadWithSdk.mock.calls[0]![1]).toMatchObject({ onProgress, signal, workspaceId: null })
    expect(fetchMock.mock.calls.filter(([url]) => url === "/v1/upload")).toHaveLength(0)
  })

  it("switch off: a file over its direct limit is refused with today's words, and nothing goes through the lane", async () => {
    const fetchMock = stubServer(laneOn(null))
    const err = await uploadFile(video(120 * MIB)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(UploadTooLargeError)
    expect((err as Error).message).toBe("clip.mp4 is 120 MB. The largest video you can upload is 95 MB.")
    expect(lane.uploadWithSdk).not.toHaveBeenCalled()
    expect(fetchMock.mock.calls.filter(([url]) => url === "/v1/upload")).toHaveLength(0)
  })

  it("switch off: a file within its limit goes in one request, as before (through the SDK, never the lane)", async () => {
    stubServer(laneOn(null))
    lane.uploadWithSdk.mockResolvedValue({ url: "https://cdn/f" })
    const file = video(70 * MIB)
    await expect(uploadFile(file)).resolves.toMatchObject({ url: "https://cdn/f" })
    expect(lane.uploadWithSdk).toHaveBeenCalledTimes(1)
    expect(lane.uploadWithSdk).toHaveBeenCalledWith(file, expect.objectContaining({ plan: { route: "direct", mayBeTooLarge: false } }))
  })

  it("refuses a file over the lane's own limit before sending it", async () => {
    stubServer(laneOn(64 * MIB))
    const err = await uploadFile(video(LANE_MAX + 1)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(UploadTooLargeError)
    expect((err as Error).message).toBe("clip.mp4 is 10,240.1 MB. The largest video you can upload is 10,240 MB.")
    expect(lane.uploadWithSdk).not.toHaveBeenCalled()
  })

  const failWith = (failure: SdkUploadFailure) => lane.uploadWithSdk.mockRejectedValue(new SdkUploadFailed(failure))

  it.each([
    ["interrupted", "The upload of clip.mp4 was interrupted. Try again to continue from where it stopped."],
    ["interruptedRetry", "The upload of clip.mp4 was interrupted. Try again."],
    ["unavailable", "Large uploads are not available right now, so clip.mp4 could not be uploaded. Try again later."],
    ["busy", "Large uploads are busy right now. Try clip.mp4 again in a moment."],
    ["tooManyOpen", "You have too many unfinished large uploads. Finish one of them, or try clip.mp4 again later."],
    ["inProgress", "clip.mp4 is still being uploaded or saved. Try again in a moment."],
    ["tooLong", "clip.mp4 is too long to upload. Choose a shorter video or audio file."],
  ] as const)("words a lane failure (%s) for the person", async (reason, text) => {
    stubServer(laneOn(64 * MIB))
    failWith({ kind: "lane", reason })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const err = await uploadFile(video(70 * MIB)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(UploadLaneError)
    expect(uploadFailureText(err, "clip.mp4")).toBe(text)
    // A worded refusal: shown as it is, never logged.
    expect(warn).not.toHaveBeenCalled()
  })

  it("is in the interface language", async () => {
    useLocaleStore.setState({ locale: "de" })
    stubServer(laneOn(64 * MIB))
    failWith({ kind: "lane", reason: "interrupted" })
    const err = await uploadFile(video(70 * MIB)).catch((e: unknown) => e)
    expect((err as Error).message).toBe("Der Upload von „clip.mp4“ wurde unterbrochen. Versuche es noch einmal, um dort weiterzumachen, wo er aufgehört hat.")
  })

  it("turns the SDK's other refusals into the editor's own errors", async () => {
    stubServer(laneOn(64 * MIB))
    failWith({ kind: "storageFull", serverMessage: "Storage limit exceeded", usedBytes: 5, quotaBytes: 10, remainingBytes: 5, tier: "pro" })
    const full = await uploadFile(video(70 * MIB)).catch((e: unknown) => e)
    expect(full).toBeInstanceOf(StorageExceededError)
    expect(full).toMatchObject({ usedBytes: 5, quotaBytes: 10, tier: "pro" })

    failWith({ kind: "tooLarge", limitBytes: DIRECT_VIDEO, uploadKind: "video" })
    await expect(uploadFile(video(120 * MIB))).rejects.toThrow("clip.mp4 is 120 MB. The largest video you can upload is 95 MB.")

    failWith({ kind: "refused", code: "upload_not_found", serverMessage: "This upload no longer exists. Start the upload again.", status: 400 })
    const refused = await uploadFile(video(70 * MIB)).catch((e: unknown) => e)
    expect(refused).toBeInstanceOf(UploadRefusedError)
    expect((refused as Error).message).toBe("This upload no longer exists. Start the upload again.")
  })

  it("a cancelled upload rejects with the caller's own reason", async () => {
    stubServer(laneOn(64 * MIB))
    const reason = new DOMException("cancelled", "AbortError")
    lane.uploadWithSdk.mockRejectedValue(reason)
    await expect(uploadFile(video(70 * MIB))).rejects.toBe(reason)
  })
})
