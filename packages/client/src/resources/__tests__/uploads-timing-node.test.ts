/**
 * Upload timing outside a browser, against a real HTTP server that reads the
 * body slowly: an upload is cut only when its bytes stop moving, never by how
 * long it takes, and the server has the answer allowance once the last byte
 * is sent. The limits are scaled down to keep the tests short.
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import { createClient, StaticTokenAuth, idempotencyKeyOf } from "../../index.js"
import type { ClientOptions, UploadProgress } from "../../index.js"
import { multipartBlob, supportsRequestStreams } from "../../upload-transport.js"
import { startUploadServer, type UploadServer, type UploadServerBehaviour } from "../../__tests__/helpers/upload-server.js"
import { isByKeyCall, isLimitsCall } from "../../__tests__/helpers/limits-calls.js"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"

/** A wall-time upper bound, widened on CI's slower runners. */
const within = (ms: number) => scaledTimeout(ms)

const MB = 1024 * 1024
const video = (bytes: number) => new File([new Uint8Array(bytes)], "clip.mp4", { type: "video/mp4" })

let server: UploadServer | undefined
afterEach(async () => {
  vi.unstubAllGlobals()
  await server?.close()
  server = undefined
})

async function serve(behaviour: UploadServerBehaviour) {
  server = await startUploadServer(behaviour)
  return server
}

const clientFor = (s: UploadServer, extra: Partial<ClientOptions> = {}) =>
  createClient({ baseUrl: s.url, auth: new StaticTokenAuth("t"), ...extra })

/** The arrivals' spread: how long the bytes kept coming in. */
const spread = (arrivals: readonly number[]) => arrivals.at(-1)! - arrivals[0]!

describe("Node: the runtime's fetch takes a streamed body", () => {
  it("is detected from what the runtime does", () => {
    expect(typeof XMLHttpRequest).toBe("undefined")
    expect(supportsRequestStreams()).toBe(true)
  })

  it("a slow upload far longer than the stall limit succeeds, without onProgress", async () => {
    const s = await serve({ tickMs: 25 })
    const started = Date.now()
    const result = await clientFor(s, { uploadStallTimeoutMs: 400 }).uploads.upload(video(3 * MB))
    expect(result.sizeBytes).toBeGreaterThan(3 * MB)
    const [got] = s.received
    expect(got!.complete).toBe(true)
    // The bytes kept arriving, a little at a time, for several stall limits.
    expect(spread(got!.arrivals)).toBeGreaterThan(1200)
    expect(got!.arrivals.length).toBeGreaterThan(20)
    expect(Date.now() - started).toBeGreaterThan(1200)
    // The body's length is still sent, so the server sees an ordinary request.
    expect(Number(got!.headers["content-length"])).toBe(got!.bytes)
    expect(got!.headers["transfer-encoding"]).toBeUndefined()
    expect(got!.headers["content-type"]).toMatch(/^multipart\/form-data; boundary=/)
  }, scaledTimeout(15_000))

  it("the same slow upload succeeds with onProgress, reported once at the end", async () => {
    const s = await serve({ tickMs: 25 })
    const progress: UploadProgress[] = []
    await clientFor(s, { uploadStallTimeoutMs: 400 }).uploads.upload(video(3 * MB), { onProgress: (p) => progress.push(p) })
    expect(spread(s.received[0]!.arrivals)).toBeGreaterThan(1200)
    expect(progress).toEqual([{ loaded: 3 * MB, total: 3 * MB }])
  }, scaledTimeout(15_000))

  it("an explicit timeoutMs still cuts the same slow upload, counted from the start", async () => {
    const s = await serve({ tickMs: 25 })
    const started = Date.now()
    const err = await clientFor(s, { timeoutMs: 600 }).uploads.upload(video(3 * MB)).catch((e: unknown) => e)
    expect((err as DOMException).name).toBe("AbortError")
    const elapsed = Date.now() - started
    expect(elapsed).toBeGreaterThanOrEqual(550)
    expect(elapsed).toBeLessThan(within(1200))
    expect(s.received[0]!.complete).toBe(false)
  }, scaledTimeout(15_000))

  it("an upload whose bytes stop is cut after the stall limit, not the answer allowance", async () => {
    const s = await serve({ tickMs: 5, stallAfterBytes: 1 * MB })
    const total = 48 * MB
    const started = Date.now()
    const err = await clientFor(s, { uploadStallTimeoutMs: 500, uploadAnswerTimeoutMs: 60_000 })
      .uploads.upload(video(total))
      .catch((e: unknown) => e)
    const elapsed = Date.now() - started
    expect((err as DOMException).name).toBe("AbortError")
    // Cut while the body was still going up: far less than the file arrived.
    expect(s.received[0]!.bytes).toBeLessThan(total / 2)
    expect(elapsed).toBeGreaterThanOrEqual(450)
    // Far sooner than the answer allowance (60 s) would have cut it.
    expect(elapsed).toBeLessThan(within(5_000))
  }, scaledTimeout(15_000))

  it("once the last byte is sent the server has the answer allowance, and no more", async () => {
    const slow = await serve({ tickMs: 0, answerDelayMs: 1_500 })
    const started = Date.now()
    const err = await clientFor(slow, { uploadStallTimeoutMs: 5_000, uploadAnswerTimeoutMs: 600 })
      .uploads.upload(video(64 * 1024))
      .catch((e: unknown) => e)
    expect((err as DOMException).name).toBe("AbortError")
    expect(slow.received[0]!.complete).toBe(true)
    // Cut by the 600 ms allowance, well before the server's 1.5 s answer.
    expect(Date.now() - started).toBeLessThan(within(1_400))
    await slow.close()

    // An answer within the allowance, though later than the stall limit.
    server = await startUploadServer({ tickMs: 0, answerDelayMs: 700 })
    await expect(
      clientFor(server, { uploadStallTimeoutMs: 300, uploadAnswerTimeoutMs: 2_000 }).uploads.upload(video(64 * 1024)),
    ).resolves.toMatchObject({ category: "video" })
  }, scaledTimeout(15_000))

  it("the caller's signal cancels the upload with its reason", async () => {
    const s = await serve({ tickMs: 25 })
    const controller = new AbortController()
    const pending = clientFor(s).uploads.upload(video(8 * MB), { signal: controller.signal })
    await vi.waitFor(() => expect(s.received[0]?.bytes ?? 0).toBeGreaterThan(0))
    controller.abort(new Error("stopped"))
    await expect(pending).rejects.toThrow("stopped")
    await vi.waitFor(() => expect(s.received[0]!.closedEarly).toBe(true))
    expect(s.received[0]!.complete).toBe(false)
  }, scaledTimeout(15_000))

  it("uploadJson is timed as an upload and sends its JSON with its length", async () => {
    const s = await serve({ tickMs: 25, keepBody: true })
    const doc = { blob: "x".repeat(2 * MB) }
    await expect(clientFor(s, { uploadStallTimeoutMs: 400 }).uploads.uploadJson(doc)).resolves.toEqual({ url: "https://cdn.example.com/doc.json" })
    const got = s.received[0]!
    expect(spread(got.arrivals)).toBeGreaterThan(400)
    expect(got.headers["content-type"]).toBe("application/json")
    expect(Number(got.headers["content-length"])).toBe(got.bytes)
    expect(JSON.parse(Buffer.concat(got.chunks).toString("utf8"))).toEqual(doc)
  }, scaledTimeout(15_000))

  it("a runtime that refuses a stream body for the request gets the body whole", async () => {
    const s = await serve({ tickMs: 0, keepBody: true })
    const RealRequest = globalThis.Request
    // Refuses a stream body anywhere but the capability check's own probe.
    class RefusingRequest extends RealRequest {
      constructor(input: RequestInfo | URL, init?: RequestInit) {
        if (init?.body instanceof ReadableStream && !String(input).startsWith("http://localhost/")) throw new TypeError("stream bodies are not supported here")
        super(input, init)
      }
    }
    vi.stubGlobal("Request", RefusingRequest)
    const realFetch = globalThis.fetch
    const bodies: unknown[] = []
    vi.stubGlobal("fetch", (input: string | Request, init?: RequestInit) => {
      if (!isLimitsCall(input instanceof RealRequest ? input.url : input)) bodies.push(input instanceof RealRequest ? "stream" : init?.body)
      return realFetch(input, init)
    })
    await expect(clientFor(s).uploads.upload(video(1000))).resolves.toMatchObject({ category: "video" })
    expect(bodies.map((b) => (b === "stream" ? b : b instanceof FormData ? "form" : typeof b))).toEqual(["form"])
    expect(s.received).toHaveLength(1)
  }, scaledTimeout(15_000))

  it("a network failure is never sent again: one request, rejected as fetch rejects it", async () => {
    const closed = await startUploadServer({ tickMs: 0 })
    const url = closed.url
    await closed.close()
    const realFetch = globalThis.fetch
    let calls = 0
    let asks = 0
    vi.stubGlobal("fetch", (input: string | Request, init?: RequestInit) => {
      const address = input instanceof Request ? input.url : input
      // The limits read fails the same way first, and the upload is sent unchecked.
      if (isByKeyCall(address)) asks++
      else if (!isLimitsCall(address)) calls++
      return realFetch(input, init)
    })
    const err = await createClient({ baseUrl: url, auth: new StaticTokenAuth("t") }).uploads.upload(video(1000)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(TypeError)
    expect(calls).toBe(1)
    // What became of it is asked once (the ask cannot reach the server either), never by sending the file.
    expect(asks).toBe(1)
    expect(idempotencyKeyOf(err)).toMatch(/^sdk-upload-/)
  }, scaledTimeout(15_000))

  it("a 307 sends the same body again to the new address, keeping the authorization on the same origin", async () => {
    const s = await serve({ tickMs: 0, keepBody: true, redirect: { status: 307, location: "/v1/upload-moved" } })
    await expect(clientFor(s).uploads.upload(video(300_000))).resolves.toMatchObject({ category: "video" })
    const [first, second] = s.received
    expect(second!.path).toBe("/v1/upload-moved")
    expect(second!.method).toBe("POST")
    expect(second!.bytes).toBe(first!.bytes)
    expect(Buffer.concat(second!.chunks).equals(Buffer.concat(first!.chunks))).toBe(true)
    expect(second!.headers.authorization).toBe("Bearer t")
    expect(Number(second!.headers["content-length"])).toBe(second!.bytes)
  }, scaledTimeout(15_000))

  it("a 308 to another origin sends the body there without the authorization", async () => {
    const other = await startUploadServer({ tickMs: 0, keepBody: true })
    try {
      const s = await serve({ tickMs: 0, redirect: { status: 308, location: `${other.url}/v1/upload` } })
      await expect(clientFor(s).uploads.upload(video(50_000))).resolves.toMatchObject({ category: "video" })
      expect(other.received).toHaveLength(1)
      expect(other.received[0]!.bytes).toBe(s.received[0]!.bytes)
      expect(other.received[0]!.headers.authorization).toBeUndefined()
    } finally {
      await other.close()
    }
  }, scaledTimeout(15_000))

  it("a 303 goes on as a GET without the body", async () => {
    const s = await serve({ tickMs: 0, redirect: { status: 303, location: "/v1/upload-result" } })
    await clientFor(s).uploads.upload(video(1000))
    expect(s.received[1]!.method).toBe("GET")
    expect(s.received[1]!.bytes).toBe(0)
  }, scaledTimeout(15_000))
})

describe("Node: a runtime whose fetch takes no streamed body", () => {
  it("sends the body as it is, not held to the stall limit", async () => {
    // The detection builds a Request; without one the runtime is taken to have no stream bodies.
    vi.stubGlobal("Request", undefined)
    expect(supportsRequestStreams()).toBe(false)
    const s = await serve({ tickMs: 25 })
    const result = await clientFor(s, { uploadStallTimeoutMs: 100, uploadAnswerTimeoutMs: 2_000 }).uploads.upload(video(2 * MB))
    expect(result.category).toBe("video")
    // Far longer than the stall limit, which does not apply here.
    expect(spread(s.received[0]!.arrivals)).toBeGreaterThan(400)
  }, scaledTimeout(15_000))

  it("is held to one total limit: the answer allowance plus its size at 16 KB/s", async () => {
    vi.stubGlobal("Request", undefined)
    // The server takes the whole body, then would answer only after 20 s.
    const s = await serve({ tickMs: 0, answerDelayMs: 20_000 })
    const bytes = 16 * 1024 // a multipart body a little over that: about 1 s at the floor rate
    const started = Date.now()
    const err = await clientFor(s, { uploadAnswerTimeoutMs: 500 }).uploads.upload(video(bytes)).catch((e: unknown) => e)
    const elapsed = Date.now() - started
    expect((err as DOMException).name).toBe("AbortError")
    expect(elapsed).toBeGreaterThanOrEqual(1_450)
    expect(elapsed).toBeLessThan(within(5_000))
  }, scaledTimeout(30_000))
})

describe("multipartBlob: the body a runtime would send for the form", () => {
  it("matches the runtime's own encoding, byte for byte but the boundary", async () => {
    const form = new FormData()
    form.append("name", 'A "quoted"\nname')
    form.append("file", new File([new Uint8Array([0, 1, 2, 250])], 'clip "1".mp4', { type: "video/mp4" }))
    form.append("plain", new Blob(["raw"]))
    const ours = multipartBlob(form)
    const theirs = new Request("http://localhost/", { method: "POST", body: form })
    const theirBoundary = theirs.headers.get("content-type")!.split("boundary=")[1]!
    const ourBoundary = ours.contentType.split("boundary=")[1]!
    const theirText = Buffer.from(await theirs.arrayBuffer()).toString("latin1").replaceAll(theirBoundary, "B")
    const ourText = Buffer.from(await ours.blob.arrayBuffer()).toString("latin1").replaceAll(ourBoundary, "B")
    expect(ourText).toBe(theirText)
  })
})
