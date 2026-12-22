/**
 * Every `POST /v1/upload` carries an `Idempotency-Key`, and an upload whose
 * answer is lost asks `GET /v1/uploads/by-key/:key` what became of it instead
 * of sending the file again. Against a real HTTP server (Node's own fetch,
 * the streamed body), and in a browser (XMLHttpRequest stubbed).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  createClient,
  FileTooLargeError,
  IdempotencyKeyReusedError,
  idempotencyKeyOf,
  NotFoundError,
  StaticTokenAuth,
  UploadInProgressError,
  UploadsBusyError,
  throwFromResponse,
} from "../../index.js"
import type { ClientOptions, UploadResult } from "../../index.js"
import { UPLOAD_RECOVERY_TIMING } from "../../upload-key.js"
import { startUploadServer, UPLOAD_ANSWER, type UploadServer, type UploadServerBehaviour } from "../../__tests__/helpers/upload-server.js"
import { isByKeyCall, isLimitsCall } from "../../__tests__/helpers/limits-calls.js"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"

const KEY_SHAPE = /^[A-Za-z0-9_.:-]{8,200}$/
const STORED: UploadResult = { ...UPLOAD_ANSWER, assetId: "asset_stored", sizeBytes: 1234 }
const video = (bytes: number) => new File([new Uint8Array(bytes)], "clip.mp4", { type: "video/mp4" })

let server: UploadServer | undefined
afterEach(async () => {
  vi.unstubAllGlobals()
  await server?.close()
  server = undefined
})

async function serve(behaviour: Partial<UploadServerBehaviour>) {
  server = await startUploadServer({ tickMs: 0, ...behaviour })
  return server
}

const clientFor = (s: UploadServer, extra: Partial<ClientOptions> = {}) =>
  createClient({ baseUrl: s.url, auth: new StaticTokenAuth("t"), ...extra })

const keyOf = (s: UploadServer, i = 0) => s.received[i]!.headers["idempotency-key"] as string

const stored = { status: 200, body: { data: STORED } }
const notStored = { status: 404, body: { error: { code: "not_found", message: "No upload with this Idempotency-Key is stored." } } }
const inProgress = (retryAfter: string) => ({
  status: 409,
  headers: { "Retry-After": retryAfter },
  body: { error: { code: "upload_in_progress", message: "still running", retryAfterSeconds: Number(retryAfter) } },
})

describe("the key", () => {
  it("is sent with every upload: random, new per call, within the server's shape", async () => {
    const s = await serve({})
    const c = clientFor(s)
    await c.uploads.upload(video(1000))
    await c.uploads.upload(video(1000))
    const [a, b] = [keyOf(s, 0), keyOf(s, 1)]
    expect(a).toMatch(KEY_SHAPE)
    expect(a).toMatch(/^sdk-upload-[0-9a-f-]{36}$/)
    expect(b).toMatch(KEY_SHAPE)
    expect(a).not.toBe(b)
    expect(s.byKeyReads).toEqual([])
  })

  it("is the caller's when it gives one, on upload and on uploadLarge's direct route", async () => {
    const s = await serve({})
    const c = clientFor(s)
    await c.uploads.upload(video(1000), { idempotencyKey: "retry-of-file-1" })
    await c.uploads.uploadLarge(video(1000), { idempotencyKey: "retry-of-file-2" })
    expect([keyOf(s, 0), keyOf(s, 1)]).toEqual(["retry-of-file-1", "retry-of-file-2"])
    expect(s.received.map((r) => r.path)).toEqual(["/v1/upload", "/v1/upload"])
  })

  it("from the caller is refused before anything is sent when it is malformed", async () => {
    const s = await serve({})
    const c = clientFor(s)
    for (const bad of ["short", "has space in it", "x".repeat(201), "ünïcode-key", ""]) {
      await expect(c.uploads.upload(video(1000), { idempotencyKey: bad })).rejects.toThrow(TypeError)
      await expect(c.uploads.uploadLarge(video(1000), { idempotencyKey: bad })).rejects.toThrow(/idempotencyKey/)
      await expect(c.uploads.byKey(bad)).rejects.toThrow(TypeError)
    }
    expect(s.received).toEqual([])
    expect(s.limitsReads.count).toBe(0)
    expect(s.byKeyReads).toEqual([])
  })

  it("is made with getRandomValues where randomUUID is missing (a page that is not secure)", async () => {
    const s = await serve({})
    const real = globalThis.crypto
    vi.stubGlobal("crypto", { getRandomValues: (a: Uint8Array) => real.getRandomValues(a) })
    await clientFor(s).uploads.upload(video(1000))
    expect(keyOf(s)).toMatch(/^sdk-upload-[0-9a-f]{32}$/)
  })

  it("a file the limits refuse sends nothing and asks nothing", async () => {
    const s = await serve({
      limits: {
        status: 200,
        body: { data: { direct: { video: { maxBytes: 500, mimeTypes: ["video/mp4"] } }, large: { available: false, kinds: [], maxBytes: 0, maxDurationSeconds: 0 } } },
      },
    })
    const err = await clientFor(s).uploads.upload(video(1000)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(FileTooLargeError)
    expect(idempotencyKeyOf(err)).toBeUndefined()
    expect(s.received).toEqual([])
    expect(s.byKeyReads).toEqual([])
  })
})

describe("a lost answer (Node's fetch, a real server)", () => {
  it("the file was stored: its result is returned, the body sent once", async () => {
    const s = await serve({ answer: () => ({ reset: true }), byKey: () => stored })
    await expect(clientFor(s).uploads.upload(video(300_000))).resolves.toEqual(STORED)
    expect(s.received).toHaveLength(1)
    expect(s.received[0]!.complete).toBe(true)
    expect(s.byKeyReads).toEqual([keyOf(s)])
  })

  it("a connection cut while the body was still going up: asked the same way", async () => {
    const s = await serve({ resetAfterBytes: 64 * 1024, byKey: () => stored })
    await expect(clientFor(s).uploads.upload(video(1_000_000))).resolves.toEqual(STORED)
    expect(s.received).toHaveLength(1)
    expect(s.received[0]!.complete).toBe(false)
    expect(s.byKeyReads).toEqual([keyOf(s)])
  })

  it("a gateway's own answer (502, not JSON of the server's) is a lost answer too", async () => {
    const s = await serve({ answer: () => ({ status: 502, body: "<html>Bad Gateway</html>" }), byKey: () => stored })
    await expect(clientFor(s).uploads.upload(video(1000))).resolves.toEqual(STORED)
    expect(s.received).toHaveLength(1)
  })

  it("the server's own refusal is not (503 uploads_busy): thrown as before, nothing asked", async () => {
    const s = await serve({ answer: () => ({ status: 503, body: { error: { code: "uploads_busy", message: "busy" } } }), byKey: () => stored })
    const err = await clientFor(s).uploads.upload(video(1000)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(UploadsBusyError)
    expect(idempotencyKeyOf(err)).toBe(keyOf(s))
    expect(s.byKeyReads).toEqual([])
  })

  it("still running: waits the Retry-After, then returns the stored file", async () => {
    const s = await serve({ answer: () => ({ reset: true }), byKey: (_k, n) => (n === 1 ? inProgress("1") : stored) })
    const started = Date.now()
    await expect(clientFor(s).uploads.upload(video(1000))).resolves.toEqual(STORED)
    expect(Date.now() - started).toBeGreaterThanOrEqual(950)
    expect(s.byKeyReads).toHaveLength(2)
    expect(s.received).toHaveLength(1)
  }, scaledTimeout(10_000))

  it("not stored: the upload's own failure, carrying its key, the body sent once", async () => {
    const s = await serve({ answer: () => ({ reset: true }), byKey: () => notStored })
    const err = await clientFor(s).uploads.upload(video(1000), { idempotencyKey: "app-key-0001" }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(TypeError)
    expect(idempotencyKeyOf(err)).toBe("app-key-0001")
    expect((err as { idempotencyKey?: string }).idempotencyKey).toBe("app-key-0001")
    // Not enumerable: a logged or serialized error does not carry it.
    expect(Object.keys(err as object)).not.toContain("idempotencyKey")
    expect(s.received).toHaveLength(1)
    expect(s.byKeyReads).toEqual(["app-key-0001"])
  })

  it("an older server (no by-key route, nor a 405 for it): the upload's own failure", async () => {
    for (const answer of [undefined, { status: 405, body: { error: "Method Not Allowed", statusCode: 405 } }]) {
      const s = await serve({ answer: () => ({ reset: true }), ...(answer ? { byKey: () => answer } : {}) })
      const err = await clientFor(s).uploads.upload(video(1000)).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(TypeError)
      expect(s.byKeyReads).toHaveLength(1)
      expect(s.received).toHaveLength(1)
      await s.close()
      server = undefined
    }
  })

  it("asks that get no answer are tried a few times, then the upload's own failure", async () => {
    const s = await serve({ answer: () => ({ reset: true }), byKey: () => ({ status: 502, text: "<html>gateway</html>" }) })
    const saved = UPLOAD_RECOVERY_TIMING.unansweredWaitMs
    UPLOAD_RECOVERY_TIMING.unansweredWaitMs = 50
    try {
      const err = await clientFor(s).uploads.upload(video(1000)).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(TypeError)
      expect(s.byKeyReads).toHaveLength(UPLOAD_RECOVERY_TIMING.unansweredAsks)
    } finally {
      UPLOAD_RECOVERY_TIMING.unansweredWaitMs = saved
    }
  })

  it("stops at the bound while the first upload is still running, with UploadInProgressError", async () => {
    const s = await serve({ answer: () => ({ reset: true }), byKey: () => inProgress("1") })
    const saved = UPLOAD_RECOVERY_TIMING.totalMs
    UPLOAD_RECOVERY_TIMING.totalMs = 1_500
    try {
      const err = await clientFor(s).uploads.upload(video(1000)).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(UploadInProgressError)
      expect((err as UploadInProgressError).retryAfterSec).toBe(1)
      expect(idempotencyKeyOf(err)).toBe(keyOf(s))
      expect(s.byKeyReads.length).toBeGreaterThanOrEqual(2)
      expect(s.received).toHaveLength(1)
    } finally {
      UPLOAD_RECOVERY_TIMING.totalMs = saved
    }
  }, scaledTimeout(10_000))

  it("the caller's abort while waiting stops at once and asks no more", async () => {
    const s = await serve({ answer: () => ({ reset: true }), byKey: () => inProgress("30") })
    const controller = new AbortController()
    const pending = clientFor(s).uploads.upload(video(1000), { signal: controller.signal }).catch((e: unknown) => e)
    await vi.waitFor(() => expect(s.byKeyReads).toHaveLength(1), { timeout: scaledTimeout(5_000) })
    const reason = new Error("stopped")
    controller.abort(reason)
    const started = Date.now()
    expect(await pending).toBe(reason)
    expect(Date.now() - started).toBeLessThan(1000)
    // The caller's own reason is theirs: never given the key.
    expect(idempotencyKeyOf(reason)).toBeUndefined()
    await new Promise((r) => setTimeout(r, 100))
    expect(s.byKeyReads).toHaveLength(1)
  })

  it("the caller's abort of the upload itself never asks", async () => {
    const s = await serve({ tickMs: 50, byKey: () => stored })
    const controller = new AbortController()
    const pending = clientFor(s).uploads.upload(video(2_000_000), { signal: controller.signal }).catch((e: unknown) => e)
    await vi.waitFor(() => expect(s.received[0]?.bytes ?? 0).toBeGreaterThan(0), { timeout: scaledTimeout(5_000) })
    const reason = new Error("stopped")
    controller.abort(reason)
    expect(await pending).toBe(reason)
    expect(idempotencyKeyOf(reason)).toBeUndefined()
    expect(s.byKeyReads).toEqual([])
  })
})

describe("a key that carried another file", () => {
  const reused = { status: 422, body: { error: { code: "idempotency_key_reused", message: "This Idempotency-Key was already used for a different file." } } }

  it("recovery sends the size of the file this call sent", async () => {
    const s = await serve({ answer: () => ({ reset: true }), byKey: () => stored })
    await clientFor(s).uploads.upload(video(1000))
    expect(s.byKeySentBytes).toEqual(["1000"])
  })

  it("after a lost answer, a stored file of another size is never returned: IdempotencyKeyReusedError carrying the key", async () => {
    // The key first carried a 999-byte file; this call sends 1000 bytes with it, and its answer is lost.
    const s = await serve({ answer: () => ({ reset: true }), byKey: (_k, _n, sentBytes) => (sentBytes === "999" ? stored : reused) })
    const err = await clientFor(s).uploads.upload(video(1000), { idempotencyKey: "kept-key-0001" }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(IdempotencyKeyReusedError)
    expect(err).not.toEqual(STORED)
    expect(idempotencyKeyOf(err)).toBe("kept-key-0001")
    expect(s.byKeyReads).toEqual(["kept-key-0001"])
    expect(s.received).toHaveLength(1)
  })

  it("uploads.byKey with sentBytes: passes it, and a 422 is IdempotencyKeyReusedError; a malformed size sends nothing", async () => {
    const s = await serve({ byKey: (_k, _n, sentBytes) => (sentBytes === "999" ? stored : reused) })
    const c = clientFor(s)
    await expect(c.uploads.byKey("abc-12345", { sentBytes: 999 })).resolves.toEqual(STORED)
    await expect(c.uploads.byKey("abc-12345", { sentBytes: 1000 })).rejects.toBeInstanceOf(IdempotencyKeyReusedError)
    for (const bad of [0, -1, 1.5, Number.NaN]) {
      await expect(c.uploads.byKey("abc-12345", { sentBytes: bad })).rejects.toThrow(TypeError)
    }
    expect(s.byKeySentBytes).toEqual(["999", "1000"])
  })
})

describe("the bounds of the recovery", () => {
  it("a 5xx carrying a route's own error code is the server's answer, not a lost one: thrown at once, nothing asked", async () => {
    for (const status of [500, 502]) {
      const s = await serve({ answer: () => ({ status, body: { error: { code: "media_record_failed", message: "not kept" } } }), byKey: () => stored })
      const err = await clientFor(s).uploads.upload(video(1000)).catch((e: unknown) => e)
      expect(err).toMatchObject({ status, code: "media_record_failed", message: "not kept" })
      expect(s.byKeyReads).toEqual([])
      await s.close()
      server = undefined
    }
  })

  it("a Retry-After longer than what is left of the bound is cut to it: the 2-minute bound never overruns", async () => {
    const s = await serve({ answer: () => ({ reset: true }), byKey: () => inProgress("30") })
    const saved = UPLOAD_RECOVERY_TIMING.totalMs
    UPLOAD_RECOVERY_TIMING.totalMs = 1_000
    try {
      const started = Date.now()
      const err = await clientFor(s).uploads.upload(video(1000)).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(UploadInProgressError)
      expect(Date.now() - started).toBeLessThan(scaledTimeout(5_000))
    } finally {
      UPLOAD_RECOVERY_TIMING.totalMs = saved
    }
  }, scaledTimeout(40_000))

  it("a 200 without data reads as nothing stored", async () => {
    const s = await serve({ byKey: () => ({ status: 200, body: {} }) })
    await expect(clientFor(s).uploads.byKey("abc-12345")).resolves.toBeNull()
  })
})

describe("the upload itself answered", () => {
  it("409 upload_in_progress: the body is not sent again; the stored file is waited for", async () => {
    const s = await serve({ answer: () => inProgress("1"), byKey: () => stored })
    const started = Date.now()
    await expect(clientFor(s).uploads.upload(video(1000), { idempotencyKey: "same-key-again" })).resolves.toEqual(STORED)
    expect(Date.now() - started).toBeGreaterThanOrEqual(950)
    expect(s.received).toHaveLength(1)
    expect(s.byKeyReads).toEqual(["same-key-again"])
  }, scaledTimeout(10_000))

  it("409, then nothing stored: NotFoundError carrying the key, never the file sent again", async () => {
    const s = await serve({ answer: () => inProgress("1"), byKey: () => notStored })
    const err = await clientFor(s).uploads.upload(video(1000), { idempotencyKey: "same-key-again" }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(NotFoundError)
    expect(idempotencyKeyOf(err)).toBe("same-key-again")
    expect(s.received).toHaveLength(1)
  }, scaledTimeout(10_000))

  it("422 idempotency_key_reused: IdempotencyKeyReusedError carrying the key, nothing asked", async () => {
    const s = await serve({
      answer: () => ({ status: 422, body: { error: { code: "idempotency_key_reused", message: "used for a different file" } } }),
      byKey: () => stored,
    })
    const err = await clientFor(s).uploads.upload(video(1000), { idempotencyKey: "used-key-0001" }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(IdempotencyKeyReusedError)
    expect(err).toMatchObject({ code: "idempotency_key_reused", status: 422, message: "used for a different file" })
    expect(idempotencyKeyOf(err)).toBe("used-key-0001")
    expect(s.byKeyReads).toEqual([])
  })
})

describe("uploads.byKey", () => {
  it("200: the stored file; 404: null; a server without the route: null", async () => {
    const s = await serve({ byKey: (_k, n) => (n === 1 ? stored : notStored) })
    const c = clientFor(s)
    await expect(c.uploads.byKey("abc-12345")).resolves.toEqual(STORED)
    await expect(c.uploads.byKey("abc-12345")).resolves.toBeNull()
    expect(s.byKeyReads).toEqual(["abc-12345", "abc-12345"])
    await s.close()
    const older = await serve({})
    await expect(clientFor(older).uploads.byKey("abc-12345")).resolves.toBeNull()
  })

  it("409: UploadInProgressError with the Retry-After in seconds", async () => {
    const s = await serve({ byKey: () => inProgress("3") })
    const err = await clientFor(s).uploads.byKey("abc-12345").catch((e: unknown) => e)
    expect(err).toBeInstanceOf(UploadInProgressError)
    expect(err).toMatchObject({ code: "upload_in_progress", status: 409, retryAfterSec: 3 })
  })

  it("encodes the key in the path", async () => {
    const s = await serve({ byKey: () => stored })
    await clientFor(s).uploads.byKey("a:b.c_d-e")
    expect(s.byKeyReads).toEqual(["a:b.c_d-e"])
  })
})

describe("in a browser (XMLHttpRequest)", () => {
  class FakeXhr {
    static instances: FakeXhr[] = []
    headers: Record<string, string> = {}
    url = ""
    status = 0
    statusText = ""
    responseText = ""
    readonly upload: { onprogress: ((e: ProgressEvent) => void) | null; onload: (() => void) | null } = { onprogress: null, onload: null }
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    onabort: (() => void) | null = null
    private responseHeaders = ""
    constructor() {
      FakeXhr.instances.push(this)
    }
    open(_method: string, url: string) {
      this.url = url
    }
    setRequestHeader(name: string, value: string) {
      this.headers[name] = value
    }
    send() {}
    abort() {
      this.onabort?.()
    }
    getAllResponseHeaders() {
      return this.responseHeaders
    }
    respond(status: number, body: unknown, headers = "") {
      this.status = status
      this.responseText = JSON.stringify(body)
      this.responseHeaders = `content-type: application/json\r\n${headers}`
      this.onload?.()
    }
    fail() {
      this.onerror?.()
    }
  }
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
  const browser = (fetch: (url: string) => Promise<Response>) =>
    createClient({ baseUrl: "https://api.example.com", auth: new StaticTokenAuth("t"), fetch: fetch as unknown as typeof globalThis.fetch })
  const opened = async () => {
    await vi.waitFor(() => expect(FakeXhr.instances.length).toBeGreaterThan(0))
    return FakeXhr.instances[0]!
  }

  beforeEach(() => {
    FakeXhr.instances = []
    vi.stubGlobal("XMLHttpRequest", FakeXhr)
  })

  it("the key reaches the XMLHttpRequest, the caller's too, with and without onProgress", async () => {
    for (const options of [{}, { onProgress: () => {} }, { idempotencyKey: "browser-key-1" }, { idempotencyKey: "browser-key-2", onProgress: () => {} }]) {
      FakeXhr.instances = []
      const pending = browser(async () => json(404, {})).uploads.upload(video(1000), options)
      const xhr = await opened()
      const expected = "idempotencyKey" in options ? options.idempotencyKey : expect.stringMatching(/^sdk-upload-/)
      expect(xhr.headers["Idempotency-Key"]).toEqual(expected)
      xhr.respond(200, { data: STORED })
      await expect(pending).resolves.toEqual(STORED)
    }
  })

  it("a request that got no answer asks by key through the client's fetch, and returns the stored file", async () => {
    const fetch = vi.fn(async (url: string) => (isByKeyCall(url) ? json(200, { data: STORED }) : json(404, {})))
    const pending = browser(fetch).uploads.upload(video(1000), { onProgress: () => {} })
    const xhr = await opened()
    xhr.fail()
    await expect(pending).resolves.toEqual(STORED)
    expect(FakeXhr.instances).toHaveLength(1)
    expect(fetch.mock.calls.map((c) => String(c[0])).filter((u) => !isLimitsCall(u))).toEqual([
      `https://api.example.com/v1/uploads/by-key/${xhr.headers["Idempotency-Key"]}?sentBytes=1000`,
    ])
  })

  it("409 upload_in_progress to the upload: no second XMLHttpRequest, the file is waited for", async () => {
    const fetch = vi.fn(async (url: string) => (isByKeyCall(url) ? json(200, { data: STORED }) : json(404, {})))
    const pending = browser(fetch).uploads.upload(video(1000), { idempotencyKey: "browser-retry" })
    const xhr = await opened()
    xhr.respond(409, { error: { code: "upload_in_progress", message: "running", retryAfterSeconds: 1 } }, "retry-after: 1\r\n")
    await expect(pending).resolves.toEqual(STORED)
    expect(FakeXhr.instances).toHaveLength(1)
  }, scaledTimeout(10_000))

  describe("on a page whose API is on another origin", () => {
    beforeEach(() => vi.stubGlobal("location", { origin: "https://app.example.com" }))
    const limitsAnswer = {
      data: { direct: { video: { maxBytes: 10_000, mimeTypes: ["video/mp4"] } }, large: { available: false, kinds: [], maxBytes: 0, maxDurationSeconds: 0 } },
    }

    it("a server that answered the limits gets the key (it allows the header)", async () => {
      const fetch = vi.fn(async (url: string) => (isLimitsCall(url) ? json(200, limitsAnswer) : json(404, {})))
      const pending = browser(fetch).uploads.upload(video(1000))
      const xhr = await opened()
      expect(xhr.headers["Idempotency-Key"]).toMatch(/^sdk-upload-/)
      xhr.respond(200, { data: STORED })
      await expect(pending).resolves.toEqual(STORED)
    })

    it("limits that could not be read: no key, exactly as before (an older server may refuse the header), and nothing asked after a lost answer", async () => {
      const fetch = vi.fn(async (_url: string) => json(404, {}))
      const pending = browser(fetch).uploads.upload(video(1000))
      const xhr = await opened()
      expect(xhr.headers).not.toHaveProperty("Idempotency-Key")
      xhr.fail()
      const err = await pending.catch((e: unknown) => e)
      expect(err).toBeInstanceOf(TypeError)
      expect(idempotencyKeyOf(err)).toBeUndefined()
      expect(fetch.mock.calls.filter((c) => isByKeyCall(String(c[0])))).toEqual([])
    })

    it("the caller's own key is always sent", async () => {
      const pending = browser(async () => json(404, {})).uploads.upload(video(1000), { idempotencyKey: "browser-own-1" })
      const xhr = await opened()
      expect(xhr.headers["Idempotency-Key"]).toBe("browser-own-1")
      xhr.respond(200, { data: STORED })
      await expect(pending).resolves.toEqual(STORED)
    })

    it("a page on the API's own origin gets the key without the limits", async () => {
      vi.stubGlobal("location", { origin: "https://api.example.com" })
      const pending = browser(async () => json(404, {})).uploads.upload(video(1000))
      const xhr = await opened()
      expect(xhr.headers["Idempotency-Key"]).toMatch(/^sdk-upload-/)
      xhr.respond(200, { data: STORED })
      await expect(pending).resolves.toEqual(STORED)
    })
  })

  it("a lost answer and nothing stored: the TypeError, carrying the key", async () => {
    const fetch = vi.fn(async (_url: string) => json(404, { error: { code: "not_found", message: "none" } }))
    const pending = browser(fetch).uploads.upload(video(1000), { idempotencyKey: "browser-lost-1" })
    const xhr = await opened()
    xhr.fail()
    const err = await pending.catch((e: unknown) => e)
    expect(err).toBeInstanceOf(TypeError)
    expect(idempotencyKeyOf(err)).toBe("browser-lost-1")
    expect(FakeXhr.instances).toHaveLength(1)
  })
})

describe("the error mapping", () => {
  it("idempotency_key_reused is IdempotencyKeyReusedError at the server's status; upload_in_progress reads Retry-After, else the body", () => {
    const reused = (() => {
      try {
        throwFromResponse(409, { error: { code: "idempotency_key_reused", message: "used" } })
      } catch (e) {
        return e
      }
    })()
    expect(reused).toBeInstanceOf(IdempotencyKeyReusedError)
    expect(reused).toMatchObject({ status: 409, code: "idempotency_key_reused", message: "used" })
    const fromBody = (() => {
      try {
        throwFromResponse(409, { error: { code: "upload_in_progress", message: "running", retryAfterSeconds: 4 } })
      } catch (e) {
        return e
      }
    })()
    expect(fromBody).toMatchObject({ retryAfterSec: 4, details: { retryAfterSeconds: 4 } })
    expect(fromBody).toBeInstanceOf(UploadInProgressError)
  })

  it("the message is the one a plain NodaroError had: the envelope's, else the code", () => {
    const caught = (status: number, body: unknown) => {
      try {
        throwFromResponse(status, body as Record<string, unknown>)
      } catch (e) {
        return e as Error
      }
    }
    expect(caught(422, { error: { code: "idempotency_key_reused" } })!.message).toBe("idempotency_key_reused")
    expect(caught(409, { error: { code: "upload_in_progress" } })!.message).toBe("upload_in_progress")
  })
})
