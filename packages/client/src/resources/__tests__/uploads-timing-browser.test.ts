/**
 * Upload timing in a browser (XMLHttpRequest stubbed): every request that
 * carries a file goes out with XMLHttpRequest, with or without `onProgress`,
 * and is cut only when its bytes stop moving; once the body is sent the
 * server has the answer allowance. An explicit `timeoutMs` keeps its old
 * meaning. Runs on the default limits (60 s stall, 5 min answer) with fake
 * timers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createClient, StaticTokenAuth, UPLOAD_MAX_BYTES } from "../../index.js"
import type { ClientOptions, UploadResult } from "../../index.js"
import { isByKeyCall, isLimitsCall, withoutLimits } from "../../__tests__/helpers/limits-calls.js"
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
  thumbnailUrl: null,
  category: "video",
  filename: "clip.mp4",
  mimeType: "video/mp4",
  sizeBytes: 1000,
  r2Key: "uploads/videos/v.mp4",
}

const json = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response

const clip = () => new File([new Uint8Array(1000)], "clip.mp4", { type: "video/mp4" })

class FakeXhr {
  static instances: FakeXhr[] = []
  method = ""
  url = ""
  headers: Record<string, string> = {}
  body: unknown = undefined
  aborted = false
  status = 0
  statusText = ""
  responseText = ""
  readonly upload: { onprogress: ((e: ProgressEvent) => void) | null; onload: (() => void) | null } = { onprogress: null, onload: null }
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
  }
  abort() {
    this.aborted = true
    this.onabort?.()
  }
  getAllResponseHeaders() {
    return "content-type: application/json\r\n"
  }
  progress(loaded: number, total: number) {
    this.upload.onprogress?.({ loaded, total, lengthComputable: total > 0 } as ProgressEvent)
  }
  /** The whole body has been sent. */
  bodySent() {
    this.upload.onload?.()
  }
  respond(status: number, body: unknown = {}) {
    this.status = status
    this.statusText = "OK"
    this.responseText = JSON.stringify(body)
    this.onload?.()
  }
}

const SECOND = 1000
const MINUTE = 60 * SECOND

/** A browser client: no `fetch` given (the runtime's own), unless the test passes one. */
const browserClient = (extra: Partial<ClientOptions> = {}) =>
  createClient({ baseUrl: "https://api.example.com", auth: new StaticTokenAuth("t"), ...extra })

async function firstXhr(): Promise<FakeXhr> {
  await vi.advanceTimersByTimeAsync(0)
  expect(FakeXhr.instances).toHaveLength(1)
  return FakeXhr.instances[0]!
}

beforeEach(() => {
  FakeXhr.instances = []
  vi.stubGlobal("XMLHttpRequest", FakeXhr)
  // The runtime's fetch must not be used for an upload here. A lost answer
  // asks GET /v1/uploads/by-key/:key with it: a server without that route.
  vi.stubGlobal("fetch", vi.fn(async (url: string) => (isByKeyCall(url) ? json(404, { error: "Not Found", statusCode: 404 }) : json(500, {}))))
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("uploads.upload in a browser, without onProgress", () => {
  it("goes out with XMLHttpRequest, and a ten-minute upload whose bytes keep moving is not cut", async () => {
    const pending = browserClient().uploads.upload(clip())
    const xhr = await firstXhr()
    expect([xhr.method, xhr.url]).toEqual(["POST", "https://api.example.com/v1/upload"])
    expect(xhr.body).toBeInstanceOf(FormData)
    expect(xhr.headers).not.toHaveProperty("Content-Type")
    // Ten minutes, a few bytes every 30 s: far past the old 60 s limit from the start.
    for (let step = 1; step <= 20; step++) {
      await vi.advanceTimersByTimeAsync(30 * SECOND)
      xhr.progress(step * 60, 1250)
    }
    expect(xhr.aborted).toBe(false)
    xhr.bodySent()
    xhr.respond(200, { data: RESULT })
    await expect(pending).resolves.toEqual(RESULT)
    expect(withoutLimits(vi.mocked(globalThis.fetch).mock.calls)).toEqual([])
  })

  it("is cut 60 s after its bytes stop, with fetch's AbortError", async () => {
    const pending = browserClient().uploads.upload(clip())
    const caught = pending.catch((e: unknown) => e)
    const xhr = await firstXhr()
    for (let step = 1; step <= 10; step++) {
      await vi.advanceTimersByTimeAsync(30 * SECOND)
      xhr.progress(step * 50, 1250)
    }
    await vi.advanceTimersByTimeAsync(60 * SECOND - 1)
    expect(xhr.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(xhr.aborted).toBe(true)
    expect(((await caught) as DOMException).name).toBe("AbortError")
  })

  it("a runtime that reports no progress at all is not cut at the stall limit, but at the total limit", async () => {
    const caught = browserClient().uploads.upload(clip()).catch((e: unknown) => e)
    const xhr = await firstXhr()
    await vi.advanceTimersByTimeAsync(4 * MINUTE)
    expect(xhr.aborted).toBe(false)
    // The total: the 5 min answer allowance plus the ~1.2 KB body at 16 KB/s (under 0.1 s).
    await vi.advanceTimersByTimeAsync(1 * MINUTE + 100)
    expect(xhr.aborted).toBe(true)
    expect(((await caught) as DOMException).name).toBe("AbortError")
  })

  it("once a byte has been reported, the stall limit holds", async () => {
    const caught = browserClient().uploads.upload(clip()).catch((e: unknown) => e)
    const xhr = await firstXhr()
    xhr.progress(10, 1250)
    await vi.advanceTimersByTimeAsync(60 * SECOND)
    expect(xhr.aborted).toBe(true)
    await caught
  })

  it("every byte reported switches to the answer allowance even when the upload's load never fires", async () => {
    const caught = browserClient().uploads.upload(clip()).catch((e: unknown) => e)
    const xhr = await firstXhr()
    xhr.progress(625, 1250)
    xhr.progress(1250, 1250) // no bodySent(): React Native fires no upload load
    await vi.advanceTimersByTimeAsync(5 * MINUTE - 1)
    expect(xhr.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(xhr.aborted).toBe(true)
    await caught
  })

  it("once the body is sent, the server has 5 minutes to answer, not 60 s", async () => {
    const caught = browserClient().uploads.upload(clip()).catch((e: unknown) => e)
    const xhr = await firstXhr()
    xhr.progress(1250, 1250)
    xhr.bodySent()
    await vi.advanceTimersByTimeAsync(5 * MINUTE - 1)
    expect(xhr.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(xhr.aborted).toBe(true)
    expect(((await caught) as DOMException).name).toBe("AbortError")
  })

  it("a late progress event after the body was sent does not bring the stall limit back", async () => {
    const pending = browserClient().uploads.upload(clip())
    const xhr = await firstXhr()
    xhr.bodySent()
    xhr.progress(1250, 1250)
    await vi.advanceTimersByTimeAsync(4 * MINUTE)
    expect(xhr.aborted).toBe(false)
    xhr.respond(200, { data: RESULT })
    await expect(pending).resolves.toEqual(RESULT)
  })

  it("the limits are the client's options", async () => {
    const caught = browserClient({ uploadStallTimeoutMs: 10 * SECOND, uploadAnswerTimeoutMs: 20 * SECOND }).uploads.upload(clip()).catch((e: unknown) => e)
    const xhr = await firstXhr()
    await vi.advanceTimersByTimeAsync(9 * SECOND)
    xhr.progress(1250, 1250)
    xhr.bodySent()
    await vi.advanceTimersByTimeAsync(20 * SECOND - 1)
    expect(xhr.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(xhr.aborted).toBe(true)
    await caught
  })

  it("the caller's signal cancels it with the signal's reason", async () => {
    const controller = new AbortController()
    const pending = browserClient().uploads.upload(clip(), { signal: controller.signal })
    const xhr = await firstXhr()
    controller.abort(new Error("stopped"))
    await expect(pending).rejects.toThrow("stopped")
    expect(xhr.aborted).toBe(true)
  })

  it("a client made for another workspace keeps the rule", async () => {
    const pending = browserClient().withWorkspace("ws_1").uploads.upload(clip())
    const xhr = await firstXhr()
    expect(xhr.headers["X-Nodaro-Workspace"]).toBe("ws_1")
    for (let step = 1; step <= 4; step++) {
      await vi.advanceTimersByTimeAsync(50 * SECOND)
      xhr.progress(step * 10, 1250)
    }
    expect(xhr.aborted).toBe(false)
    xhr.respond(200, { data: RESULT })
    await expect(pending).resolves.toEqual(RESULT)
  })
})

describe("an explicit timeoutMs keeps its meaning", () => {
  it("without onProgress: the request goes through fetch, cut that long after the start", async () => {
    // The limits read is answered at once (an older server): the upload's own request is what is timed.
    const fetch = vi.fn((url: string, init: RequestInit) => isLimitsCall(url) || isByKeyCall(url) ? Promise.resolve(json(404, {})) : new Promise<Response>((_resolve, reject) => {
      init.signal!.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError")), { once: true })
    }))
    vi.stubGlobal("fetch", fetch)
    const caught = browserClient({ timeoutMs: 90 * SECOND }).uploads.upload(clip()).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(90 * SECOND - 1)
    expect(withoutLimits(fetch.mock.calls)).toHaveLength(1)
    expect(FakeXhr.instances).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(((await caught) as DOMException).name).toBe("AbortError")
  })

  it("and is carried by withWorkspace", async () => {
    const fetch = vi.fn((url: string, init: RequestInit) => isLimitsCall(url) || isByKeyCall(url) ? Promise.resolve(json(404, {})) : new Promise<Response>((_resolve, reject) => {
      init.signal!.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError")), { once: true })
    }))
    vi.stubGlobal("fetch", fetch)
    const caught = browserClient({ timeoutMs: 1000 }).withWorkspace("ws_1").uploads.upload(clip()).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(1000)
    expect(((await caught) as DOMException).name).toBe("AbortError")
    expect(FakeXhr.instances).toEqual([])
  })
})

describe("a client given its own fetch", () => {
  it("still sends an upload without onProgress with XMLHttpRequest, under the stall limit", async () => {
    // Every other request (the limits, the by-key ask after the lost answer): a server without the route.
    const fetch = vi.fn(async (_url: string) => json(404, {}))
    const caught = browserClient({ fetch: fetch as unknown as typeof globalThis.fetch }).uploads.upload(clip()).catch((e: unknown) => e)
    const xhr = await firstXhr()
    xhr.progress(10, 1250)
    await vi.advanceTimersByTimeAsync(60 * SECOND)
    expect(xhr.aborted).toBe(true)
    expect(((await caught) as DOMException).name).toBe("AbortError")
    // The by-key ask goes through the client's fetch; the file never does.
    expect(withoutLimits(fetch.mock.calls).map((call) => String(call[0]))).toEqual([
      `https://api.example.com/v1/uploads/by-key/${xhr.headers["Idempotency-Key"]}?sentBytes=1000`,
    ])
    expect(FakeXhr.instances).toHaveLength(1)
  })
})

describe("uploads.uploadJson in a browser", () => {
  it("goes out with XMLHttpRequest as JSON, timed as an upload", async () => {
    const pending = browserClient().uploads.uploadJson({ a: 1 })
    const xhr = await firstXhr()
    expect(xhr.body).toBe('{"a":1}')
    expect(xhr.headers["Content-Type"]).toBe("application/json")
    await vi.advanceTimersByTimeAsync(50 * SECOND)
    xhr.progress(4, 7)
    await vi.advanceTimersByTimeAsync(50 * SECOND)
    expect(xhr.aborted).toBe(false)
    xhr.respond(200, { url: "https://cdn.example.com/doc.json" })
    await expect(pending).resolves.toEqual({ url: "https://cdn.example.com/doc.json" })
  })
})

describe("uploads.uploadJson in a browser, from a client given its own fetch", () => {
  it("stays on that fetch (a wrapper may rewrite the JSON), under the total limit only", async () => {
    let answer: (res: Response) => void = () => {}
    const fetch = vi.fn((_url: string, _init: RequestInit) => new Promise<Response>((resolve) => { answer = resolve }))
    const pending = browserClient({ fetch: fetch as unknown as typeof globalThis.fetch }).uploads.uploadJson({ a: 1 })
    await vi.advanceTimersByTimeAsync(4 * MINUTE)
    expect(FakeXhr.instances).toEqual([])
    expect(fetch).toHaveBeenCalledOnce()
    expect(fetch.mock.calls[0]![1].body).toBe('{"a":1}')
    answer(json(200, { url: "https://cdn.example.com/doc.json" }))
    await expect(pending).resolves.toEqual({ url: "https://cdn.example.com/doc.json" })
  })

  it("is cut at that total: the answer allowance plus the body at 16 KB/s", async () => {
    const fetch = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal!.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError")), { once: true })
    }))
    const doc = { blob: "x".repeat(16 * 1024 - 11) } // 16 KB of JSON: one second at the floor rate
    const caught = browserClient({ fetch: fetch as unknown as typeof globalThis.fetch }).uploads.uploadJson(doc).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(5 * MINUTE + 999)
    expect(fetch.mock.calls[0]![1].signal!.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(((await caught) as DOMException).name).toBe("AbortError")
  })
})

describe("uploads.uploadLarge's parts", () => {
  const BIG = UPLOAD_MAX_BYTES + 3
  const PART = Math.ceil(BIG / 3)
  const bigFile = () =>
    ({ size: BIG, type: "video/mp4", name: "talk.mp4", slice: (start: number, end: number) => ({ size: end - start }) as unknown as Blob }) as unknown as Blob
  const api = () =>
    vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.endsWith("/v1/uploads/large/start")) return json(200, { token: "tok", partSize: PART, partUrls: [1, 2, 3].map((i) => `https://store.test/part/${i}`) })
      if (url.endsWith("/v1/uploads/large/complete")) return json(200, { data: RESULT })
      return json(200, {})
    })

  it("a part that stalls is cut after the stall limit and tried again; complete waits the answer allowance", async () => {
    const fetch = api()
    const pending = browserClient({ fetch: fetch as unknown as typeof globalThis.fetch }).uploads.uploadLarge(bigFile(), { concurrency: 1, onProgress: () => {} })
    await vi.advanceTimersByTimeAsync(0)
    const first = FakeXhr.instances[0]!
    // Moving for five minutes: not cut.
    for (let i = 1; i <= 10; i++) {
      await vi.advanceTimersByTimeAsync(30 * SECOND)
      first.progress(i, PART)
    }
    expect(first.aborted).toBe(false)
    // Then stuck: cut after 60 s, and the part goes again.
    await vi.advanceTimersByTimeAsync(60 * SECOND)
    expect(first.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(0)
    const retry = FakeXhr.instances[1]!
    expect(retry.url).toBe(first.url)
    for (const xhr of [retry]) {
      xhr.bodySent()
      xhr.respond(200)
    }
    for (let n = 3; n <= 4; n++) {
      await vi.advanceTimersByTimeAsync(0)
      FakeXhr.instances[n - 1]!.bodySent()
      FakeXhr.instances[n - 1]!.respond(200)
    }
    await expect(pending).resolves.toEqual(RESULT)
    const complete = fetch.mock.calls.find((c) => (c[0] as string).endsWith("/complete"))!
    expect(complete).toBeDefined()
  })

  it("without onProgress a part goes out with XMLHttpRequest too, never the client's fetch", async () => {
    const fetch = api()
    const pending = browserClient({ fetch: fetch as unknown as typeof globalThis.fetch }).uploads.uploadLarge(bigFile(), { concurrency: 1 })
    for (let n = 1; n <= 3; n++) {
      await vi.advanceTimersByTimeAsync(0)
      const xhr = FakeXhr.instances[n - 1]!
      expect([xhr.method, xhr.url]).toEqual(["PUT", `https://store.test/part/${n}`])
      expect(xhr.headers).toEqual({})
      xhr.bodySent()
      xhr.respond(200)
    }
    await expect(pending).resolves.toEqual(RESULT)
    expect(withoutLimits(fetch.mock.calls).map((c) => new URL(c[0] as string).pathname)).toEqual(["/v1/uploads/large/start", "/v1/uploads/large/complete"])
  })
})
