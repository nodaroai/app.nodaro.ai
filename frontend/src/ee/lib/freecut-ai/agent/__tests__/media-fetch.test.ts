import { beforeAll, describe, expect, it, vi } from "vitest"
import { fetchMedia, MAX_MEDIA_BYTES } from "../media-fetch"

// jsdom's Blob has no arrayBuffer(), which every browser has: read it the way jsdom can.
beforeAll(() => {
  if (typeof Blob.prototype.arrayBuffer === "function") return
  Blob.prototype.arrayBuffer = function arrayBuffer(this: Blob) {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as ArrayBuffer)
      reader.onerror = () => reject(reader.error)
      reader.readAsArrayBuffer(this)
    })
  }
})

/**
 * The panel fetches an agent's file from the person's Media itself (the bytes
 * never pass through the server's relay): over https only, at most
 * `MAX_MEDIA_BYTES`, held once (never as pieces plus a copy of them), and it
 * can be stopped.
 */
const URL_ = "https://cdn.nodaro.ai/uploads/u/clip.mp4"

/** A body of numbered bytes (1, 2, 3, …) in pieces of the given sizes. */
const bodyOf = (chunks: number[]) => {
  let next = 1
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const size of chunks) controller.enqueue(Uint8Array.from({ length: size }, () => next++ % 256))
      controller.close()
    },
  })
}
const numbered = (length: number) => Array.from({ length }, (_, i) => (i + 1) % 256)

describe("fetchMedia", () => {
  it("answers the bytes, in order, and their type", async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(bodyOf([3, 4]), { headers: { "content-type": "video/mp4" } }))
    const got = await fetchMedia(URL_, { fetch, fallbackType: "video/quicktime" })
    expect(got).toMatchObject({ ok: true, type: "video/mp4" })
    expect(got.ok && [...new Uint8Array(got.buffer)]).toEqual(numbered(7))
    expect(fetch.mock.calls[0]![1]).toMatchObject({ credentials: "omit" })
  })

  it("a file of stated length is read into one buffer of exactly that size", async () => {
    const fetch = vi.fn(async () => new Response(bodyOf([2, 3, 2]), { headers: { "content-length": "7" } }))
    const got = await fetchMedia(URL_, { fetch })
    expect(got.ok && got.buffer.byteLength).toBe(7)
    expect(got.ok && got.buffer.resizable).toBe(false)
    expect(got.ok && [...new Uint8Array(got.buffer)]).toEqual(numbered(7))
  })

  it("a body longer than its stated length (sent compressed) is still read whole", async () => {
    const fetch = vi.fn(async () => new Response(bodyOf([4, 4, 4]), { headers: { "content-length": "5" } }))
    const got = await fetchMedia(URL_, { fetch })
    expect(got.ok && [...new Uint8Array(got.buffer)]).toEqual(numbered(12))
  })

  it("a body that ends before its stated length is a failed fetch, not a short file", async () => {
    const fetch = vi.fn(async () => new Response(bodyOf([3]), { headers: { "content-length": "9" } }))
    await expect(fetchMedia(URL_, { fetch })).resolves.toEqual({ ok: false, reason: "failed" })
  })

  it("refuses a file larger than the cap, by its stated length or as it streams", async () => {
    const stated = vi.fn(async () => new Response(bodyOf([1]), { headers: { "content-length": "11" } }))
    await expect(fetchMedia(URL_, { fetch: stated, maxBytes: 10 })).resolves.toEqual({ ok: false, reason: "too_large" })
    const streamed = vi.fn(async () => new Response(bodyOf([6, 6])))
    await expect(fetchMedia(URL_, { fetch: streamed, maxBytes: 10 })).resolves.toEqual({ ok: false, reason: "too_large" })
    const lied = vi.fn(async () => new Response(bodyOf([6, 6]), { headers: { "content-length": "6" } }))
    await expect(fetchMedia(URL_, { fetch: lied, maxBytes: 10 })).resolves.toEqual({ ok: false, reason: "too_large" })
  })

  it("the cap is 512 MiB", () => {
    expect(MAX_MEDIA_BYTES).toBe(512 * 1024 ** 2)
  })

  it("fetches only https addresses", async () => {
    const fetch = vi.fn(async () => new Response(bodyOf([1])))
    for (const address of ["http://cdn.nodaro.ai/u/a.png", "http://localhost:9000/u/a.png", "http://127.0.0.1/u/a.png", "file:///etc/passwd", "data:image/png;base64,AAAA", "blob:https://app.nodaro.ai/1", "javascript:alert(1)", "not a url"]) {
      await expect(fetchMedia(address, { fetch })).resolves.toEqual({ ok: false, reason: "not_https" })
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  it("a missing file and a failed fetch are told apart", async () => {
    await expect(fetchMedia(URL_, { fetch: vi.fn(async () => new Response("", { status: 404 })) })).resolves.toEqual({ ok: false, reason: "not_found" })
    await expect(fetchMedia(URL_, { fetch: vi.fn(async () => new Response("", { status: 500 })) })).resolves.toEqual({ ok: false, reason: "failed" })
    await expect(fetchMedia(URL_, { fetch: vi.fn(async () => Promise.reject(new TypeError("offline"))) })).resolves.toEqual({ ok: false, reason: "failed" })
  })

  it("can be stopped before it answers", async () => {
    const controller = new AbortController()
    const fetch = vi.fn(async (_: string, init?: RequestInit) => {
      controller.abort()
      if (init?.signal?.aborted) throw new DOMException("aborted", "AbortError")
      return new Response(bodyOf([1]))
    })
    await expect(fetchMedia(URL_, { fetch, signal: controller.signal })).resolves.toEqual({ ok: false, reason: "aborted" })
  })

  it("can be stopped while the body arrives", async () => {
    const controller = new AbortController()
    const fetch = vi.fn(
      async (_: string, init?: RequestInit) =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(stream) {
              stream.enqueue(new Uint8Array(3))
              init?.signal?.addEventListener("abort", () => stream.error(new DOMException("aborted", "AbortError")))
            },
          }),
          { headers: { "content-length": "10" } },
        ),
    )
    const fetching = fetchMedia(URL_, { fetch, signal: controller.signal })
    await new Promise((resolve) => setTimeout(resolve, 0))
    controller.abort()
    await expect(fetching).resolves.toEqual({ ok: false, reason: "aborted" })
  })
})
