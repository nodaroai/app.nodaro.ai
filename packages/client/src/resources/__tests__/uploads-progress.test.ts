import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createClient, StaticTokenAuth, NodaroError, StorageExceededError, UPLOAD_MAX_BYTES, idempotencyKeyOf } from "../../index.js"
import type { UploadProgress, UploadResult } from "../../index.js"
import { withoutLimits } from "../../__tests__/helpers/limits-calls.js"
import { LANE_TIMING } from "../../upload-lane.js"

// A part's retries wait (backoff); these tests are about the bytes and the timers of each try, not that wait.
const PART_WAITS = LANE_TIMING.partRetryWaitsMs
beforeEach(() => {
  LANE_TIMING.partRetryWaitsMs = [0, 0]
})
afterEach(() => {
  LANE_TIMING.partRetryWaitsMs = PART_WAITS
})

const RESULT: UploadResult = {
  url: "https://cdn.example.com/uploads/videos/v.mp4",
  assetId: "asset_1",
  thumbnailUrl: "https://cdn.example.com/uploads/videos/v_thumb.png",
  category: "video",
  filename: "clip.mp4",
  mimeType: "video/mp4",
  sizeBytes: 1000,
  r2Key: "uploads/videos/v.mp4",
}

const json = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response

/** A server without `GET /v1/uploads/by-key/:key` (nor the limits): every fetch is the framework's 404. */
const olderServer = () => vi.fn(async (_url: string) => json(404, { message: "Route not found", error: "Not Found", statusCode: 404 }))

/** The by-key asks a mocked fetch was given. */
const byKeyCalls = (fetch: ReturnType<typeof vi.fn>) =>
  fetch.mock.calls.map((call) => String(call[0])).filter((url) => url.includes("/v1/uploads/by-key/"))

/** A 1000-byte video. */
const clip = () => new File([new Uint8Array(1000)], "clip.mp4", { type: "video/mp4" })

/**
 * A stand-in for the browser's XMLHttpRequest: it records what the SDK asks of
 * it, and a test answers it (`progress`, `respond`, `fail`).
 */
class FakeXhr {
  static instances: FakeXhr[] = []
  method = ""
  url = ""
  headers: Record<string, string> = {}
  body: unknown = undefined
  sent = false
  aborted = false
  status = 0
  statusText = ""
  responseText = ""
  private responseHeaders = ""
  readonly upload: { onprogress: ((e: ProgressEvent) => void) | null } = { onprogress: null }
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null

  constructor() {
    FakeXhr.instances.push(this)
  }
  open(method: string, url: string) {
    this.method = method
    this.url = url
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value
  }
  send(body: unknown) {
    this.body = body
    this.sent = true
  }
  abort() {
    this.aborted = true
    this.onabort?.()
  }
  getAllResponseHeaders() {
    return this.responseHeaders
  }

  progress(loaded: number, total: number) {
    this.upload.onprogress?.({ loaded, total, lengthComputable: total > 0 } as ProgressEvent)
  }
  respond(status: number, body: unknown = {}) {
    this.status = status
    this.statusText = status === 200 ? "OK" : "Error"
    this.responseText = JSON.stringify(body)
    this.responseHeaders = "content-type: application/json\r\nx-request-id: r1\r\n"
    this.onload?.()
  }
  fail() {
    this.onerror?.()
  }
}

/** Waits until `n` requests have been opened, and returns the last one. */
async function opened(n: number): Promise<FakeXhr> {
  await vi.waitFor(() => expect(FakeXhr.instances).toHaveLength(n))
  return FakeXhr.instances[n - 1]!
}

function client(fetch: ReturnType<typeof vi.fn>, extra: { timeoutMs?: number; workspaceId?: string } = {}) {
  return createClient({ baseUrl: "https://api.example.com", auth: new StaticTokenAuth("t"), fetch: fetch as unknown as typeof globalThis.fetch, ...extra })
}

describe("uploads.upload without progress, in a browser", () => {
  beforeEach(() => {
    FakeXhr.instances = []
    vi.stubGlobal("XMLHttpRequest", FakeXhr)
  })
  afterEach(() => vi.unstubAllGlobals())

  it("no options, empty options, and a signal alone all send the same POST /v1/upload with XMLHttpRequest, never the client's fetch", async () => {
    for (const call of [
      (c: ReturnType<typeof client>, f: File) => c.uploads.upload(f),
      (c: ReturnType<typeof client>, f: File) => c.uploads.upload(f, {}),
      (c: ReturnType<typeof client>, f: File) => c.uploads.upload(f, { signal: new AbortController().signal }),
    ]) {
      FakeXhr.instances = []
      const fetch = vi.fn(async () => json(200, { data: RESULT }))
      const pending = call(client(fetch), clip())
      const xhr = await opened(1)
      expect(xhr.method).toBe("POST")
      expect(xhr.url).toBe("https://api.example.com/v1/upload")
      // The runtime sets the multipart Content-Type; the SDK sets none.
      expect(xhr.headers).toEqual({ "X-Nodaro-Client": expect.stringMatching(/^sdk\//), "Idempotency-Key": expect.stringMatching(/^sdk-upload-/), Authorization: "Bearer t" })
      expect(xhr.body).toBeInstanceOf(FormData)
      expect([...(xhr.body as FormData).keys()]).toEqual(["file"])
      const sent = (xhr.body as FormData).get("file") as File
      expect(sent.name).toBe("clip.mp4")
      expect(sent.size).toBe(1000)
      xhr.respond(200, { data: RESULT })
      await expect(pending).resolves.toEqual(RESULT)
      expect(withoutLimits(fetch.mock.calls)).toEqual([])
    }
  })

  it("a signal alone cancels it, rejecting with the signal's reason", async () => {
    const controller = new AbortController()
    const fetch = vi.fn()
    const pending = client(fetch).uploads.upload(clip(), { signal: controller.signal })
    const xhr = await opened(1)
    controller.abort(new Error("stopped"))
    await expect(pending).rejects.toThrow("stopped")
    expect(xhr.aborted).toBe(true)
    expect(withoutLimits(fetch.mock.calls)).toEqual([])
  })
})

describe("uploads.upload with onProgress, in a browser (XMLHttpRequest)", () => {
  beforeEach(() => {
    FakeXhr.instances = []
    vi.stubGlobal("XMLHttpRequest", FakeXhr)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("sends the same request with XMLHttpRequest and reports the file's bytes as they go up", async () => {
    const fetch = vi.fn()
    const progress: UploadProgress[] = []
    const pending = client(fetch, { workspaceId: "ws_1" }).uploads.upload(clip(), { onProgress: (p) => progress.push(p) })
    const xhr = await opened(1)

    expect(xhr.method).toBe("POST")
    expect(xhr.url).toBe("https://api.example.com/v1/upload")
    expect(xhr.headers).toEqual({
      "X-Nodaro-Client": expect.stringMatching(/^sdk\//),
      "X-Nodaro-Workspace": "ws_1",
      "Idempotency-Key": expect.stringMatching(/^sdk-upload-/),
      Authorization: "Bearer t",
    })
    expect(xhr.headers).not.toHaveProperty("Content-Type")
    expect(xhr.body).toBeInstanceOf(FormData)
    expect(((xhr.body as FormData).get("file") as File).name).toBe("clip.mp4")

    // The multipart body is the file plus 250 bytes of part headers.
    xhr.progress(0, 1250)
    xhr.progress(625, 1250)
    xhr.progress(1250, 1250)
    xhr.respond(200, { data: RESULT })

    await expect(pending).resolves.toEqual(RESULT)
    expect(withoutLimits(fetch.mock.calls)).toEqual([])
    expect(progress).toEqual([
      { loaded: 0, total: 1000 },
      { loaded: 500, total: 1000 },
      { loaded: 1000, total: 1000 },
    ])
  })

  it("says the whole file once at the end when the last progress event fell short of it", async () => {
    const progress: UploadProgress[] = []
    const pending = client(vi.fn()).uploads.upload(clip(), { onProgress: (p) => progress.push(p) })
    const xhr = await opened(1)
    xhr.progress(500, 1250)
    xhr.respond(200, { data: RESULT })
    await pending
    expect(progress).toEqual([{ loaded: 400, total: 1000 }, { loaded: 1000, total: 1000 }])
  })

  it("throws the SDK's typed error for a refusal, and never says the file arrived", async () => {
    const progress: UploadProgress[] = []
    const pending = client(vi.fn()).uploads.upload(clip(), { onProgress: (p) => progress.push(p) })
    const xhr = await opened(1)
    xhr.progress(1250, 1250)
    xhr.respond(413, { error: { code: "storage_limit_exceeded", message: "full" } })
    const err = await pending.catch((e: unknown) => e)
    expect(err).toBeInstanceOf(StorageExceededError)
    expect((err as StorageExceededError).reason).toBe("storage_limit_exceeded")
    // Every byte went up (that was reported), but the upload did not land: no second, final report.
    expect(progress).toEqual([{ loaded: 1000, total: 1000 }])
  })

  it("rejects with a TypeError, like fetch, when the request gets no answer (and a server without the by-key route stores nothing)", async () => {
    const progress: UploadProgress[] = []
    const fetch = olderServer()
    const pending = client(fetch).uploads.upload(clip(), { onProgress: (p) => progress.push(p) })
    const xhr = await opened(1)
    xhr.fail()
    const err = await pending.catch((e: unknown) => e)
    expect(err).toBeInstanceOf(TypeError)
    // The lost answer was asked about once, with the key the upload carried.
    expect(byKeyCalls(fetch)).toEqual([`https://api.example.com/v1/uploads/by-key/${xhr.headers["Idempotency-Key"]}?sentBytes=1000`])
    expect(idempotencyKeyOf(err)).toBe(xhr.headers["Idempotency-Key"])
    expect(FakeXhr.instances).toHaveLength(1)
    expect(progress).toEqual([])
  })

  it("a cancel aborts the request and rejects with the signal's reason", async () => {
    const controller = new AbortController()
    const progress: UploadProgress[] = []
    const pending = client(vi.fn()).uploads.upload(clip(), { onProgress: (p) => progress.push(p), signal: controller.signal })
    const xhr = await opened(1)
    xhr.progress(250, 1250)
    controller.abort(new Error("stopped"))
    await expect(pending).rejects.toThrow("stopped")
    expect(xhr.aborted).toBe(true)
    // A late event after the cancel is not reported.
    xhr.progress(1250, 1250)
    expect(progress).toEqual([{ loaded: 200, total: 1000 }])
  })

  it("an already-aborted signal rejects without opening a request", async () => {
    const controller = new AbortController()
    controller.abort(new Error("stopped"))
    await expect(client(vi.fn()).uploads.upload(clip(), { onProgress: () => {}, signal: controller.signal })).rejects.toThrow("stopped")
    expect(FakeXhr.instances).toEqual([])
  })

  it("the client's timeout aborts a request that stalls, with fetch's AbortError", async () => {
    vi.useFakeTimers()
    const pending = client(olderServer(), { timeoutMs: 1000 }).uploads.upload(clip(), { onProgress: () => {} })
    const caught = pending.catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(0)
    const xhr = FakeXhr.instances[0]!
    await vi.advanceTimersByTimeAsync(1000)
    const err = await caught
    expect(err).toBeInstanceOf(DOMException)
    expect((err as DOMException).name).toBe("AbortError")
    expect(xhr.aborted).toBe(true)
  })

  it("while bytes keep moving the timeout starts again from each of them, so a long upload is not cut", async () => {
    vi.useFakeTimers()
    const pending = client(vi.fn(), { timeoutMs: 1000 }).uploads.upload(clip(), { onProgress: () => {} })
    await vi.advanceTimersByTimeAsync(0)
    const xhr = FakeXhr.instances[0]!
    // Five seconds of upload, a progress event every 600 ms: far past the 1 s timeout in all.
    for (let loaded = 125; loaded <= 1250; loaded += 125) {
      await vi.advanceTimersByTimeAsync(600)
      xhr.progress(loaded, 1250)
    }
    expect(xhr.aborted).toBe(false)
    xhr.respond(200, { data: RESULT })
    await expect(pending).resolves.toEqual(RESULT)
  })

  it("once the bytes stop, the request is aborted a timeout after the last of them", async () => {
    vi.useFakeTimers()
    const pending = client(olderServer(), { timeoutMs: 1000 }).uploads.upload(clip(), { onProgress: () => {} })
    const caught = pending.catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(0)
    const xhr = FakeXhr.instances[0]!
    await vi.advanceTimersByTimeAsync(900)
    xhr.progress(1250, 1250) // the last byte; the server now has the timeout to answer
    await vi.advanceTimersByTimeAsync(999)
    expect(xhr.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(xhr.aborted).toBe(true)
    expect((await caught as DOMException).name).toBe("AbortError")
  })
})

describe("uploads.upload with onProgress where XMLHttpRequest is missing (Node)", () => {
  it("keeps the fetch request and reports once, at the end", async () => {
    expect(typeof XMLHttpRequest).toBe("undefined")
    const fetch = vi.fn(async () => json(200, { data: RESULT }))
    const progress: UploadProgress[] = []
    await expect(client(fetch).uploads.upload(clip(), { onProgress: (p) => progress.push(p) })).resolves.toEqual(RESULT)
    expect(withoutLimits(fetch.mock.calls)).toHaveLength(1)
    const [, init] = withoutLimits(fetch.mock.calls)[0] as unknown as [string, RequestInit & { headers: Record<string, string> }]
    expect(init.method).toBe("POST")
    expect(init.headers).toEqual({ "X-Nodaro-Client": expect.stringMatching(/^sdk\//), "Idempotency-Key": expect.stringMatching(/^sdk-upload-/), Authorization: "Bearer t" })
    expect(progress).toEqual([{ loaded: 1000, total: 1000 }])
  })

  it("reports nothing when the upload fails", async () => {
    const fetch = vi.fn(async () => json(413, { error: { code: "storage_limit_exceeded", message: "full" } }))
    const progress: UploadProgress[] = []
    await expect(client(fetch).uploads.upload(clip(), { onProgress: (p) => progress.push(p) })).rejects.toBeInstanceOf(StorageExceededError)
    expect(progress).toEqual([])
  })
})

describe("uploads.uploadLarge with onProgress, in a browser (XMLHttpRequest)", () => {
  beforeEach(() => {
    FakeXhr.instances = []
    vi.stubGlobal("XMLHttpRequest", FakeXhr)
  })
  afterEach(() => vi.unstubAllGlobals())

  it("a file of 500 MB or less: POST /v1/upload with XMLHttpRequest, its bytes reported as they go up", async () => {
    const fetch = vi.fn()
    const progress: Array<[number, number]> = []
    const pending = client(fetch).uploads.uploadLarge(clip(), { onProgress: (sent, total) => progress.push([sent, total]) })
    const xhr = await opened(1)
    expect(xhr.url).toBe("https://api.example.com/v1/upload")
    expect(((xhr.body as FormData).get("file") as File).name).toBe("clip.mp4")
    xhr.progress(625, 1250)
    xhr.progress(1250, 1250)
    xhr.respond(200, { data: RESULT })
    await expect(pending).resolves.toEqual(RESULT)
    expect(withoutLimits(fetch.mock.calls)).toEqual([])
    expect(progress).toEqual([[500, 1000], [1000, 1000]])
  })

  it("without onProgress it goes out with XMLHttpRequest too, never the client's fetch", async () => {
    const fetch = vi.fn(async () => json(200, { data: RESULT }))
    const pending = client(fetch).uploads.uploadLarge(clip(), { signal: new AbortController().signal })
    const xhr = await opened(1)
    expect(xhr.url).toBe("https://api.example.com/v1/upload")
    xhr.respond(200, { data: RESULT })
    await expect(pending).resolves.toEqual(RESULT)
    expect(withoutLimits(fetch.mock.calls)).toEqual([])
  })

  describe("a file over 500 MB: its parts go up with XMLHttpRequest", () => {
    const BIG = UPLOAD_MAX_BYTES + 3
    const PART = Math.ceil(BIG / 3)
    const LAST = BIG - 2 * PART
    const bigFile = () =>
      ({
        size: BIG,
        type: "video/mp4",
        name: "talk.mp4",
        slice: (start: number, end: number) => ({ size: end - start }) as unknown as Blob,
      }) as unknown as Blob

    function apiFetch() {
      return vi.fn(async (url: string) => {
        if (url.endsWith("/v1/uploads/large/start")) return json(200, { token: "tok", partSize: PART, partUrls: [1, 2, 3].map((i) => `https://store.test/part/${i}`) })
        if (url.endsWith("/v1/uploads/large/complete")) return json(200, { data: RESULT })
        if (url.endsWith("/v1/uploads/large/abort")) return json(200, { data: { aborted: true } })
        return json(404, {})
      })
    }
    const partOf = (xhr: FakeXhr) => Number(xhr.url.split("/").pop())

    it("reports the bytes of every part together, and never sends a part with fetch", async () => {
      const fetch = apiFetch()
      const progress: Array<[number, number]> = []
      const pending = client(fetch).uploads.uploadLarge(bigFile(), { onProgress: (sent, total) => progress.push([sent, total]) })
      await opened(3)
      const [p1, p2, p3] = [...FakeXhr.instances].sort((a, b) => partOf(a) - partOf(b))
      expect([p1!.method, p1!.url]).toEqual(["PUT", "https://store.test/part/1"])
      expect((p3!.body as Blob).size).toBe(LAST)
      // A part PUT carries no API headers: its address is signed.
      expect(p1!.headers).toEqual({})

      p1!.progress(PART / 2, PART)
      p2!.progress(PART / 2, PART)
      p1!.progress(PART, PART)
      p1!.respond(200)
      await vi.waitFor(() => expect(progress.at(-1)).toEqual([1.5 * PART, BIG]))
      p3!.progress(LAST, LAST)
      p3!.respond(200)
      p2!.progress(PART, PART)
      p2!.respond(200)

      await expect(pending).resolves.toEqual(RESULT)
      expect(progress).toEqual([
        [PART / 2, BIG],
        [PART, BIG],
        [1.5 * PART, BIG],
        [1.5 * PART + LAST, BIG],
        [BIG, BIG],
      ])
      expect(withoutLimits(fetch.mock.calls).map((c) => new URL(c[0] as string).pathname)).toEqual(["/v1/uploads/large/start", "/v1/uploads/large/complete"])
    })

    it("a part sent again counts only once it passes what was already reported", async () => {
      const progress: Array<[number, number]> = []
      const pending = client(apiFetch()).uploads.uploadLarge(bigFile(), { concurrency: 1, onProgress: (sent) => progress.push([sent, BIG]) })
      const first = await opened(1)
      first.progress(PART, PART)
      first.respond(200)
      const second = await opened(2)
      second.progress(PART / 2, PART)
      second.respond(503)
      const retry = await opened(3)
      expect(partOf(retry)).toBe(2)
      retry.progress(PART / 4, PART) // below what was reported: not said
      retry.progress(PART, PART)
      retry.respond(200)
      const last = await opened(4)
      last.progress(LAST, LAST)
      last.respond(200)
      await pending

      const sent = progress.map(([s]) => s)
      expect(sent).toEqual([PART, 1.5 * PART, 2 * PART, BIG])
      for (let i = 1; i < sent.length; i++) expect(sent[i]!).toBeGreaterThan(sent[i - 1]!)
    })

    it("a cancel aborts the part on its way and the upload on the server", async () => {
      const fetch = apiFetch()
      const controller = new AbortController()
      const pending = client(fetch).uploads.uploadLarge(bigFile(), { concurrency: 1, onProgress: () => {}, signal: controller.signal })
      const part = await opened(1)
      part.progress(PART / 2, PART)
      controller.abort(new Error("stopped"))
      await expect(pending).rejects.toThrow("stopped")
      expect(part.aborted).toBe(true)
      const paths = fetch.mock.calls.map((c) => new URL(c[0] as string).pathname)
      expect(paths).toContain("/v1/uploads/large/abort")
      expect(paths).not.toContain("/v1/uploads/large/complete")
    })

    it("a part that keeps failing fails the upload with upload_part_failed", async () => {
      const pending = client(apiFetch()).uploads.uploadLarge(bigFile(), { concurrency: 1, onProgress: () => {} })
      for (let n = 1; n <= 3; n++) (await opened(n)).respond(500)
      const err = await pending.catch((e: unknown) => e)
      expect(err).toBeInstanceOf(NodaroError)
      expect((err as NodaroError).code).toBe("upload_part_failed")
    })
  })
})
